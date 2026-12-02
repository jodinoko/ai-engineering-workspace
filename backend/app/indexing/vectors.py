import hashlib
import json
import os
from itertools import batched
from uuid import NAMESPACE_URL, uuid5

from ..http_client import request_json
from .chunks import document_chunks

BATCH_SIZE = 16


def collection_name(model: str) -> str:
    return "knowledge_" + hashlib.sha256(model.encode()).hexdigest()


def _qdrant(method, path, data=None, *, ignore_status=None):
    url = os.environ["QDRANT_URL"].rstrip("/") + "/collections/" + path
    response = request_json("Qdrant", method, url, data, ignore_status=ignore_status)
    if response is None:
        return None
    if response.get("status") != "ok" or response.get("result") is None:
        raise RuntimeError("Qdrant не подтвердил операцию.")
    return response["result"]


def _ensure_collection(collection: str, size: int):
    vectors = {"size": size, "distance": "Cosine"}
    info = _qdrant("GET", collection, ignore_status=404)
    if info is None:
        # Another document using this model can create the collection concurrently.
        _qdrant("PUT", collection, {"vectors": vectors}, ignore_status=409)
        info = _qdrant("GET", collection)
    config = info["config"]["params"]["vectors"]
    if config.get("size") != size or config.get("distance") != "Cosine":
        raise RuntimeError(
            "Параметры коллекции Qdrant не соответствуют модели эмбеддингов."
        )
    _ensure_text_index(collection, info)


def _embed(model: str, texts: list[str]) -> list[list[float]]:
    response = request_json(
        "Ollama",
        "POST",
        os.environ["OLLAMA_BASE_URL"].rstrip("/") + "/api/embed",
        {"model": model, "input": texts, "truncate": False},
        timeout=180,
    )
    vectors = response.get("embeddings")
    if (
        not isinstance(vectors, list)
        or len(vectors) != len(texts)
        or not all(isinstance(vector, list) and vector for vector in vectors)
    ):
        raise RuntimeError("Ollama вернула неполный набор эмбеддингов.")
    return vectors


def _confirm_write(result):
    if not isinstance(result, dict) or result.get("status") != "completed":
        raise RuntimeError("Qdrant не подтвердил завершение записи.")


def _ensure_text_index(collection, info):
    params = info["payload_schema"].get("text", {}).get("params", {})
    if not params.get("scoring"):
        # Qdrant builds this index from the payload, including previously indexed documents.
        _confirm_write(
            _qdrant(
                "PUT",
                collection + "/index?wait=true",
                {
                    "field_name": "text",
                    "field_schema": {
                        "type": "text",
                        "tokenizer": "word",
                        "scoring": {"type": "bm25"},
                    },
                },
            )
        )


def search_chunks(collection, model, documents, query, limit):
    _ensure_text_index(collection, _qdrant("GET", collection))
    allowed = {
        "should": [
            {
                "must": [
                    {"key": key, "match": {"value": doc[key]}}
                    for key in ("source_id", "path", "version")
                ]
            }
            for doc in documents
        ]
    }
    embedding_input = query
    if model.split(":")[0] == "qwen3-embedding":
        embedding_input = (
            "Instruct: Retrieve technical documentation passages that answer the query.\nQuery: "
            + query
        )
    vector = _embed(model, [embedding_input])[0]
    candidates = max(20, limit * 3)
    result = _qdrant(
        "POST",
        collection + "/points/query",
        {
            "prefetch": [
                {
                    "query": {"text": query},
                    "using": "text",
                    "filter": allowed,
                    "limit": candidates,
                },
                {"query": vector, "filter": allowed, "limit": candidates},
            ],
            "query": {"rrf": {"k": 60}},
            "limit": limit,
            "with_payload": ["source_id", "path", "version", "chunk", "page", "text"],
        },
    )
    return [point["payload"] for point in result["points"]]


def stage_document(
    source_id: int, path: str, model: str, version: str, raw: bytes
) -> str:
    collection = collection_name(model)
    offset = 0
    for batch in batched(document_chunks(path, raw), BATCH_SIZE):
        vectors = _embed(model, [text for _, text in batch])
        if offset == 0:
            _ensure_collection(collection, len(vectors[0]))
        points = []
        for index, ((page, text), vector) in enumerate(
            zip(batch, vectors, strict=True), offset
        ):
            key = json.dumps(
                [source_id, path, model, version, index], ensure_ascii=False
            )
            payload = {
                "source_id": source_id,
                "path": path,
                "model": model,
                "version": version,
                "chunk": index,
                "text": text,
            }
            if page is not None:
                payload["page"] = page
            points.append(
                {
                    "id": str(uuid5(NAMESPACE_URL, key)),
                    "vector": vector,
                    "payload": payload,
                }
            )
        _confirm_write(
            _qdrant("PUT", collection + "/points?wait=true", {"points": points})
        )
        offset += len(points)
    if offset == 0:
        raise ValueError("В документе нет текста для индексации.")
    return collection


def purge_versions(
    collection: str, source_id: int, path: str, keep_version: str | None = None
):
    conditions = {
        "must": [
            {"key": "source_id", "match": {"value": source_id}},
            {"key": "path", "match": {"value": path}},
        ],
    }
    if keep_version is not None:
        conditions["must_not"] = [{"key": "version", "match": {"value": keep_version}}]
    result = _qdrant(
        "POST",
        collection + "/points/delete?wait=true",
        {"filter": conditions},
        ignore_status=404,
    )
    if result is not None:
        _confirm_write(result)
