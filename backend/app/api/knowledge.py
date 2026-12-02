import json
from pathlib import PurePosixPath
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import StreamingResponse
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from ...knowledge_entry import RemovalTarget
from ..mac_client import mac_request, open_mac_response

router = APIRouter(prefix="/api/knowledge/sources")


class NewSource(BaseModel):
    name: str = Field(default="", max_length=100)


class NewEntry(BaseModel):
    path: str
    text: str | None = Field(default=None, max_length=350000)


def source_data(source_id: int) -> dict:
    with psycopg.connect(connect_timeout=5) as db:
        source = db.execute(
            "SELECT path FROM knowledge_sources WHERE id = %s", (source_id,)
        ).fetchone()
        if source is None:
            raise HTTPException(404, "Папка не подключена.")
        excluded = db.execute(
            "SELECT path FROM knowledge_excluded_documents WHERE source_id = %s",
            (source_id,),
        )
        return {"root": source[0], "excluded": [row[0] for row in excluded]}


@router.get("")
def list_sources():
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as db:
        return db.execute(
            "SELECT id, name, path FROM knowledge_sources ORDER BY id"
        ).fetchall()


@router.post("")
def connect_source(source: NewSource, x_workspace_action: Annotated[str, Header()]):
    if x_workspace_action != "pick-folder":
        raise HTTPException(403, "Выберите папку из Базы знаний.")
    path = mac_request("pick?purpose=knowledge", timeout=195)["path"]
    if path is None:
        return None
    name = source.name.strip() or PurePosixPath(path).name or path
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as db:
        row = db.execute(
            """INSERT INTO knowledge_sources (name, path) VALUES (%s, %s)
               ON CONFLICT DO NOTHING RETURNING id, name, path""",
            (name, path),
        ).fetchone()
        if row is None:
            raise HTTPException(409, "Эта папка уже есть в Базе знаний.")
        return row


@router.get("/{source_id}/tree")
def tree(source_id: int):
    return mac_request("knowledge/tree", source_data(source_id), timeout=90)


@router.get("/{source_id}/search")
def search(source_id: int, q: str):
    return mac_request(
        "knowledge/search", {**source_data(source_id), "query": q}, timeout=90
    )


@router.get("/{source_id}/document")
def document(source_id: int, path: str):
    response = open_mac_response(
        "knowledge/document", {**source_data(source_id), "path": path}
    )
    if response.headers.get_content_type() == "application/pdf":

        def chunks():
            with response:
                while chunk := response.read(65536):
                    yield chunk

        return StreamingResponse(
            chunks(),
            media_type="application/pdf",
            headers={"Cache-Control": "no-store"},
        )
    with response:
        return json.load(response)


@router.post("/{source_id}/entries", status_code=201)
def create(
    source_id: int,
    entry: NewEntry,
    x_workspace_action: Annotated[Literal["create-entry"], Header()],
):
    return mac_request(
        "knowledge/create", {**source_data(source_id), **entry.model_dump()}
    )


@router.delete("/{source_id}/document")
def exclude_document(source_id: int, path: str):
    return remove_entry(source_id, RemovalTarget(kind="document", path=path), False)


@router.delete("/{source_id}/entries")
def delete_entry(
    source_id: int,
    target: RemovalTarget,
    x_workspace_action: Annotated[Literal["remove-entry"], Header()],
    trash: bool = False,
):
    return remove_entry(source_id, target, trash)


def remove_entry(source_id: int, target: RemovalTarget, trash: bool):
    with psycopg.connect(connect_timeout=5) as db:
        row = db.execute(
            "SELECT path FROM knowledge_sources WHERE id = %s FOR UPDATE", (source_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(404, "Папка не подключена.")
        scope = (source_id, target.kind == "source", target.path, target.path)
        matches = "source_id=%s AND (%s OR path=%s OR starts_with(path, %s || '/'))"
        db.execute(
            f"""INSERT INTO knowledge_index_cleanup(source_id,path,collection)
                SELECT source_id,path,collection FROM knowledge_index_documents WHERE {matches}
                ON CONFLICT (source_id,path,collection) DO UPDATE SET retry_at=now()""",
            scope,
        )
        db.execute(f"DELETE FROM knowledge_index_documents WHERE {matches}", scope)
        db.execute(
            f"""UPDATE knowledge_index_items SET status='failed', error='Документ убран из Базы знаний.'
                WHERE {matches} AND status IN ('queued','running')""",
            scope,
        )
        excluded = []
        if target.kind == "source":
            db.execute("DELETE FROM knowledge_sources WHERE id = %s", (source_id,))
        elif trash:
            excluded = db.execute(
                "SELECT path FROM knowledge_excluded_documents WHERE source_id = %s",
                (source_id,),
            ).fetchall()
            db.execute(
                """DELETE FROM knowledge_excluded_documents WHERE source_id = %s
                   AND starts_with(path, %s || '/')""",
                (source_id, target.path),
            )
        else:
            db.execute(
                """INSERT INTO knowledge_excluded_documents (source_id, path) VALUES (%s, %s)
                   ON CONFLICT DO NOTHING""",
                (source_id, target.path),
            )
        if trash:
            mac_request(
                "knowledge/trash",
                {
                    "root": row[0],
                    "excluded": [r[0] for r in excluded],
                    **target.model_dump(),
                },
                timeout=40,
            )
    return {"path": target.path}
