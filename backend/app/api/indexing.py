from collections import defaultdict
from pathlib import PurePosixPath
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Header, HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from ...knowledge_entry import valid_entry_path
from ..indexing.catalog import catalog, embedding_model, file_state, manifests, states

router = APIRouter(prefix="/api/knowledge/index")
router.add_api_route("/catalog", catalog, methods=["GET"])


class Folder(BaseModel):
    source_id: int
    path: str
    recursive: bool = True

    @field_validator("path")
    @classmethod
    def check_path(cls, path):
        if path and not valid_entry_path(path):
            raise ValueError("Недопустимый путь папки.")
        return path


class Selection(BaseModel):
    folders: list[Folder] = Field(min_length=1)


@router.post("/jobs", status_code=202)
def enqueue(
    selection: Selection,
    x_workspace_action: Annotated[Literal["index-documents"], Header()],
):
    by_source = defaultdict(list)
    for folder in selection.folders:
        by_source[folder.source_id].append(folder)
    sources = manifests(by_source)
    if len(sources) != len(by_source):
        raise HTTPException(
            409, "Одна из выбранных папок была отключена. Обновите список."
        )
    job_id, count = None, 0
    with psycopg.connect(row_factory=dict_row) as db:
        model = embedding_model(db)
        for source in sources:
            if source.get("error"):
                raise HTTPException(409, source["name"] + " — " + source["error"])
            source_id = source["id"]
            if not db.execute(
                "SELECT id FROM knowledge_sources WHERE id = %s FOR UPDATE",
                (source_id,),
            ).fetchone():
                raise HTTPException(409, "Папка была отключена.")
            hidden = {
                r["path"]
                for r in db.execute(
                    "SELECT path FROM knowledge_excluded_documents WHERE source_id = %s",
                    (source_id,),
                )
            }
            direct = {f.path for f in by_source[source_id]}
            recursive = {f.path for f in by_source[source_id] if f.recursive}
            indexed, items = states(db, source_id)
            pending = {}
            for path, signature in source["files"].items():
                parents = [
                    p.as_posix() if p.parts else "" for p in PurePosixPath(path).parents
                ]
                if path in hidden or hidden.intersection(parents):
                    continue
                if parents[0] not in direct and not recursive.intersection(parents):
                    continue
                status, _ = file_state(
                    signature, model, indexed.get(path), items.get(path)
                )
                if status in ("pending", "failed"):
                    pending[path] = signature
            if not pending:
                continue
            if job_id is None:
                job_id = db.execute(
                    "INSERT INTO knowledge_index_jobs DEFAULT VALUES RETURNING id"
                ).fetchone()["id"]
            db.execute(
                """INSERT INTO knowledge_index_items(job_id,source_id,path,signature,model)
                   SELECT %s,%s,p,s,%s FROM unnest(%s::text[], %s::text[]) AS files(p,s)""",
                (job_id, source_id, model, list(pending), list(pending.values())),
            )
            count += len(pending)
    return {"job_id": job_id, "queued": count}


@router.get("/jobs")
def jobs():
    with psycopg.connect(row_factory=dict_row) as db:
        rows = db.execute(
            """SELECT i.job_id,i.source_id,s.name AS source_name,i.path,i.status,i.error
               FROM knowledge_index_items i LEFT JOIN knowledge_sources s ON s.id=i.source_id
               WHERE i.job_id IN (SELECT id FROM knowledge_index_jobs ORDER BY id DESC LIMIT 10)
                  OR i.job_id IN (SELECT job_id FROM knowledge_index_items WHERE status IN ('queued','running'))
               ORDER BY i.job_id DESC, i.id"""
        ).fetchall()
    result = {}
    for item in rows:
        job_id = item.pop("job_id")
        job = result.setdefault(
            job_id,
            {
                "id": job_id,
                "total": 0,
                "queued": 0,
                "running": 0,
                "done": 0,
                "failed": 0,
                "items": [],
            },
        )
        job["total"] += 1
        job[item["status"]] += 1
        job["items"].append(item)
    return list(result.values())
