import hashlib
import json
import os
from itertools import batched
from uuid import NAMESPACE_URL, uuid5

from ..http_client import request_json
from ..telemetry import observe, record, record_usage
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
    with observe(
        "ollama.embed", kind="embedding", model=model, batch_size=len(texts)
    ) as span:
        return _embed_batch(model, texts, span)


def _embed_batch(model, texts, span):
    response = request_json(
        "Ollama",
        "POST",
        os.environ["OLLAMA_BASE_URL"].rstrip("/") + "/api/embed",
        {"model": model, "input": texts, "truncate": False},
        timeout=180,
    )
    record_usage(span, response.get("prompt_eval_count"))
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
    return hybrid_search(
        collection,
        model,
        allowed,
        query,
        limit,
        fields=["source_id", "path", "version", "chunk", "page", "text"],
        instruction="Retrieve technical documentation passages that answer the query.",
    )


def hybrid_search(collection, model, allowed, query, limit, *, fields, instruction):
    _ensure_text_index(collection, _qdrant("GET", collection))
    embedding_input = query
    if model.split(":")[0] == "qwen3-embedding":
        embedding_input = f"Instruct: {instruction}\nQuery: {query}"
    vector = _embed(model, [embedding_input])[0]
    candidates = max(20, limit * 3)
    with observe("qdrant.hybrid", kind="retriever", limit=limit) as span:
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
                "with_payload": fields,
            },
        )
        hits = [point["payload"] for point in result["points"]]
        record(span, output={"hits": len(hits)})
        return hits


def upsert_text_batches(collection, model, records):
    offset = 0
    for batch in batched(records, BATCH_SIZE):
        vectors = _embed(model, [payload["text"] for _, payload in batch])
        if offset == 0:
            _ensure_collection(collection, len(vectors[0]))
        points = [
            {"id": str(uuid5(NAMESPACE_URL, key)), "vector": vector, "payload": payload}
            for (key, payload), vector in zip(batch, vectors, strict=True)
        ]
        _confirm_write(
            _qdrant("PUT", collection + "/points?wait=true", {"points": points})
        )
        offset += len(points)
    return offset


def stage_document(
    source_id: int, path: str, model: str, version: str, raw: bytes
) -> str:
    collection = collection_name(model)

    def records():
        for index, (page, text) in enumerate(document_chunks(path, raw)):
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
            yield key, payload

    if not upsert_text_batches(collection, model, records()):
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
