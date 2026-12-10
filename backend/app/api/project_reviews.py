from typing import Annotated, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Header, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints, field_validator

from ...knowledge_entry import valid_entry_path
from ..indexing.catalog import embedding_model, file_state, manifests, states
from .projects import project_diff

router = APIRouter(prefix="/api/projects/{project_id}")
settings_router = APIRouter(prefix="/api/settings")


class Guideline(BaseModel):
    source_id: int = Field(gt=0)
    path: str

    @field_validator("path")
    @classmethod
    def check_path(cls, path):
        if not valid_entry_path(path):
            raise ValueError("Недопустимый путь гайдлайна.")
        return path


class GuidelineSelection(BaseModel):
    documents: list[Guideline]

    @field_validator("documents")
    @classmethod
    def unique_documents(cls, documents):
        return list({(doc.source_id, doc.path): doc for doc in documents}.values())


class ReviewRequest(GuidelineSelection):
    id: UUID
    base: str
    head: str
    base_sha: str
    head_sha: str
    focus: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""


def connect():
    return psycopg.connect(connect_timeout=5, row_factory=dict_row)


def ensure_project(db, project_id):
    if not db.execute("SELECT id FROM projects WHERE id=%s", (project_id,)).fetchone():
        raise HTTPException(404, "Проект не найден.")


@settings_router.get("/guidelines")
def global_guidelines():
    with connect() as db:
        return db.execute(
            "SELECT documents FROM review_settings WHERE singleton"
        ).fetchone()


@settings_router.put("/guidelines")
def save_guidelines(selection: GuidelineSelection):
    documents = [doc.model_dump() for doc in selection.documents]
    with connect() as db:
        return db.execute(
            "UPDATE review_settings SET documents=%s WHERE singleton RETURNING documents",
            (Jsonb(documents),),
        ).fetchone()


def snapshot_documents(db, documents, sources):
    if not documents:
        return []
    model = embedding_model(db)
    by_source = {}
    for source in sources:
        source_id = source["id"]
        # Index commits, exclusions and removal take the same source lock. The review
        # pins versions in the transaction that resolves them.
        if not db.execute(
            "SELECT id FROM knowledge_sources WHERE id=%s FOR UPDATE", (source_id,)
        ).fetchone():
            continue
        indexed, items = states(db, source_id)
        versions = {
            row["path"]: row
            for row in db.execute(
                "SELECT path, version, collection FROM knowledge_index_documents WHERE source_id=%s",
                (source_id,),
            )
        }
        by_source[source_id] = (source, indexed, items, versions)
    snapshots = []
    for doc in documents:
        if doc.source_id in by_source:
            source, indexed, items, versions = by_source[doc.source_id]
            signature = source["files"].get(doc.path)
            if (
                signature is not None
                and file_state(
                    signature, model, indexed.get(doc.path), items.get(doc.path)
                )[0]
                == "indexed"
            ):
                snapshots.append(
                    {
                        **versions[doc.path],
                        "source_id": doc.source_id,
                        "source_name": source["name"],
                        "model": model,
                    }
                )
                continue
        raise HTTPException(
            409,
            f"Гайдлайн «{doc.path}» недоступен или требует индексации. Обновите выбор.",
        )
    return snapshots


def review_detail(db, project_id, review_id):
    row = db.execute(
        """SELECT id, base, head, base_sha, head_sha, diff, status, reviewer, reviewer_provider,
                  validator, validator_provider, findings, error, failed_stage, focus, created_at
           FROM branch_reviews WHERE project_id=%s AND id=%s""",
        (project_id, review_id),
    ).fetchone()
    if row:
        row["documents"] = db.execute(
            """SELECT source_id, source_name, path, version
               FROM branch_review_documents WHERE review_id=%s ORDER BY source_id, path""",
            (review_id,),
        ).fetchall()
    return row


@router.post("/reviews", status_code=202)
def start_review(
    project_id: int,
    payload: ReviewRequest,
    x_workspace_action: Annotated[Literal["start-review"], Header()],
):
    with connect() as db:
        existing = review_detail(db, project_id, payload.id)
        if existing:
            return existing
    diff = project_diff(project_id, payload.base, payload.head)
    if (diff["base_sha"], diff["head_sha"]) != (payload.base_sha, payload.head_sha):
        raise HTTPException(
            409, "Ветки изменились. Обновите сравнение и запустите ревью снова."
        )
    if not diff["files"]:
        raise HTTPException(422, "В выбранной паре веток нет изменений для ревью.")
    sources = (
        manifests({doc.source_id for doc in payload.documents})
        if payload.documents
        else []
    )
    with connect() as db:
        existing = review_detail(db, project_id, payload.id)
        if existing:
            return existing
        saved = db.execute(
            "SELECT documents FROM review_settings WHERE singleton FOR SHARE"
        ).fetchone()
        if saved["documents"] != [doc.model_dump() for doc in payload.documents]:
            raise HTTPException(
                409, "Общие гайдлайны изменились. Откройте форму запуска заново."
            )
        assignments = {
            row["role"]: row
            for row in db.execute(
                "SELECT role, provider, model FROM model_assignments WHERE role IN ('reviewer','validator')"
            )
        }
        if len(assignments) != 2:
            raise HTTPException(
                503, "Назначьте модели ревьюера и валидатора в настройках."
            )
        reviewer, validator = assignments["reviewer"], assignments["validator"]
        # Insert before taking source locks so duplicate launches serialize on the UUID.
        inserted = db.execute(
            """INSERT INTO branch_reviews(id,project_id,base,head,base_sha,head_sha,diff,
                                          reviewer,reviewer_provider,validator,validator_provider,focus)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id) DO NOTHING RETURNING id""",
            (
                payload.id,
                project_id,
                payload.base,
                payload.head,
                payload.base_sha,
                payload.head_sha,
                Jsonb(diff),
                reviewer["model"],
                reviewer["provider"],
                validator["model"],
                validator["provider"],
                payload.focus,
            ),
        ).fetchone()
        if inserted:
            with db.cursor() as cursor:
                cursor.executemany(
                    """INSERT INTO branch_review_documents(review_id,source_id,source_name,path,version,model,collection)
                       VALUES (%(review_id)s,%(source_id)s,%(source_name)s,%(path)s,%(version)s,%(model)s,%(collection)s)""",
                    [
                        {**doc, "review_id": payload.id}
                        for doc in snapshot_documents(db, payload.documents, sources)
                    ],
                )
        result = review_detail(db, project_id, payload.id)
        if result is None:
            raise HTTPException(
                409, "Идентификатор запуска уже используется в другом проекте."
            )
        return result


@router.get("/reviews")
def review_history(project_id: int, branch: str | None = None):
    with connect() as db:
        ensure_project(db, project_id)
        return db.execute(
            """SELECT id, base, head, head_sha, status, focus, created_at,
                      jsonb_array_length(findings) AS findings_count,
                      (SELECT count(*) FROM jsonb_array_elements(findings) AS item
                       WHERE item->>'verdict'='confirmed') AS confirmed_count
               FROM branch_reviews
               WHERE project_id=%s AND (%s::text IS NULL OR head=%s OR base=%s)
               ORDER BY created_at DESC, id DESC""",
            (project_id, branch, branch, branch),
        ).fetchall()


@router.get("/reviews/{review_id}")
def get_review(project_id: int, review_id: UUID):
    with connect() as db:
        result = review_detail(db, project_id, review_id)
        if result is None:
            raise HTTPException(404, "Черновик ревью не найден.")
        return result
