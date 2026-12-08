from collections import defaultdict
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, StringConstraints, model_validator

from ...knowledge_entry import valid_entry_path
from ..indexing.catalog import embedding_model, manifests
from ..indexing.vectors import collection_name, search_chunks
from ..telemetry import observe, record

router = APIRouter(prefix="/api/knowledge")


class Scope(BaseModel):
    source_id: int = Field(gt=0)
    kind: Literal["folder", "document"]
    path: str

    @model_validator(mode="after")
    def check_path(self):
        if self.kind == "folder" and not self.path:
            return self
        if not valid_entry_path(self.path):
            raise ValueError("Недопустимый путь в Базе знаний.")
        return self

    def includes(self, path):
        if self.kind == "document":
            return path == self.path
        return not self.path or path.startswith(self.path + "/")


class Search(BaseModel):
    query: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
    ]
    scopes: list[Scope] = Field(default_factory=list)
    limit: int = Field(default=5, ge=1, le=50)


@router.post("/search")
def search(request: Search):
    with observe(
        "rag.documents.search", kind="retriever", scope_count=len(request.scopes)
    ) as span:
        result = search_documents(request)
        record(
            span,
            output={"hits": len(result["hits"]), "warnings": len(result["warnings"])},
        )
        return result


def search_documents(request):
    scopes = defaultdict(list)
    for scope in request.scopes:
        scopes[scope.source_id].append(scope)
    with psycopg.connect(row_factory=dict_row) as db:
        model = embedding_model(db)
        collection = collection_name(model)
        sql = """SELECT source_id, path, version, signature FROM knowledge_index_documents
                 WHERE model = %s AND collection = %s"""
        args = [model, collection]
        if scopes:
            sql += " AND source_id = ANY(%s)"
            args.append(list(scopes))
        documents = defaultdict(list)
        for doc in db.execute(sql, args):
            source_id = doc["source_id"]
            if not scopes or any(s.includes(doc["path"]) for s in scopes[source_id]):
                documents[source_id].append(doc)

    eligible, warnings = [], []
    if documents:
        for source in manifests(documents.keys()):
            if source.get("error"):
                warnings.append(source["name"] + " — " + source["error"])
                continue
            for doc in documents[source["id"]]:
                if source["files"].get(doc["path"]) == doc["signature"]:
                    eligible.append(doc)
    try:
        hits = (
            search_chunks(collection, model, eligible, request.query, request.limit)
            if eligible
            else []
        )
    except RuntimeError as exc:
        raise HTTPException(503, str(exc)) from exc
    return {"hits": hits, "warnings": warnings}
