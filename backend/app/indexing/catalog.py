from concurrent.futures import ThreadPoolExecutor

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

from ..mac_client import mac_request

# Change when chunk boundaries or extraction rules change.
PIPELINE = "v1"


def embedding_model(db):
    return db.execute(
        "SELECT model FROM model_assignments WHERE role = 'embedding'"
    ).fetchone()["model"]


def load_sources(ids=None):
    with psycopg.connect(row_factory=dict_row) as db:
        query = "SELECT id, name, path FROM knowledge_sources"
        rows = db.execute(
            query + " ORDER BY id"
            if ids is None
            else query + " WHERE id = ANY(%s) ORDER BY id",
            () if ids is None else (list(ids),),
        ).fetchall()
        exclusions = db.execute(
            "SELECT source_id, path FROM knowledge_excluded_documents WHERE source_id = ANY(%s)",
            ([row["id"] for row in rows],),
        ).fetchall()
    by_id = {row["id"]: {**row, "excluded": []} for row in rows}
    for item in exclusions:
        by_id[item["source_id"]]["excluded"].append(item["path"])
    return list(by_id.values())


def manifest(source):
    try:
        files = mac_request(
            "knowledge/manifest",
            {"root": source["path"], "excluded": source["excluded"]},
            timeout=90,
        )["documents"]
    except HTTPException as exc:
        return {**source, "files": {}, "error": exc.detail}
    return {**source, "files": {p: PIPELINE + ":" + sig for p, sig in files.items()}}


def manifests(ids=None):
    sources = load_sources(ids)
    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(manifest, sources))


def states(db, source_id):
    indexed = db.execute(
        "SELECT path, signature, model FROM knowledge_index_documents WHERE source_id = %s",
        (source_id,),
    ).fetchall()
    attempts = db.execute(
        """SELECT DISTINCT ON (path) path, status, signature, model, error
           FROM knowledge_index_items WHERE source_id = %s ORDER BY path, id DESC""",
        (source_id,),
    ).fetchall()
    return {r["path"]: r for r in indexed}, {r["path"]: r for r in attempts}


def file_state(signature, model, indexed, item):
    if item and item["status"] in ("running", "queued"):
        return item["status"], None
    if indexed and (indexed["signature"], indexed["model"]) == (signature, model):
        return "indexed", None
    if (
        item
        and item["status"] == "failed"
        and (item["signature"], item["model"]) == (signature, model)
    ):
        return "failed", item["error"]
    return "pending", None


def catalog():
    sources = manifests()
    result = []
    with psycopg.connect(row_factory=dict_row) as db:
        model = embedding_model(db)
        for source in sources:
            indexed, items = states(db, source["id"])
            docs = []
            for path, signature in source["files"].items():
                status, error = file_state(
                    signature, model, indexed.get(path), items.get(path)
                )
                docs.append({"path": path, "status": status, "error": error})
            result.append(
                {
                    "id": source["id"],
                    "name": source["name"],
                    "error": source.get("error"),
                    "documents": docs,
                }
            )
    return {"sources": result}
