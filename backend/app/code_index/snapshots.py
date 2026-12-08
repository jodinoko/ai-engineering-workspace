import hashlib

from ..indexing.vectors import hybrid_search, upsert_text_batches

# Bump this when file selection, chunk boundaries or payload change.
PIPELINE = "v1"
MAX_CHUNKS = 3000
CHUNK_BYTES = 1100
MAX_LINE_BYTES = 1500
MAX_LINES = 40
OVERLAP_LINES = 4
HIT_FIELDS = ["project_id", "sha", "path", "line_start", "line_end", "code"]


def collection_for(model):
    return "code_" + hashlib.sha256(f"{PIPELINE}:{model}".encode()).hexdigest()


def code_chunks(text):
    # Git file line numbers use LF, not Python's broader splitlines semantics.
    lines = text.removesuffix("\n").split("\n")
    lines = [line.removesuffix("\r") for line in lines]
    sizes = [len(line.encode("utf-8")) + 1 for line in lines]
    if max(sizes, default=0) > MAX_LINE_BYTES:
        return
    start = 0
    while start < len(lines):
        end = start + 1
        size = sizes[start]
        while (
            end < len(lines)
            and end - start < MAX_LINES
            and size + sizes[end] <= CHUNK_BYTES
        ):
            size += sizes[end]
            end += 1
        code = "\n".join(lines[start:end])
        if code.strip():
            yield start + 1, end, code
        if end == len(lines):
            break
        # When only a few lines fit, avoid windows consisting mostly of duplicates.
        start = end - min(OVERLAP_LINES, (end - start) // 4)


def stage_snapshot(snapshot_id, project_id, sha, model, snapshot):
    records = []
    indexed_files = 0
    for file in snapshot["files"]:
        chunks = list(code_chunks(file["text"]))
        if not chunks:
            continue
        indexed_files += 1
        path = file["path"]
        for start, end, code in chunks:
            records.append(
                (
                    f"{snapshot_id}:{len(records)}",
                    {
                        "snapshot_id": str(snapshot_id),
                        "project_id": project_id,
                        "sha": sha,
                        "path": path,
                        "line_start": start,
                        "line_end": end,
                        "code": code,
                        "text": f"{path[:200]}\n{code}",
                    },
                )
            )
            if len(records) > MAX_CHUNKS:
                raise ValueError(
                    f"В коммите больше {MAX_CHUNKS} фрагментов исходного кода."
                )
    count = upsert_text_batches(collection_for(model), model, records)
    skipped = snapshot["skipped"] + len(snapshot["files"]) - indexed_files
    return {"files": indexed_files, "chunks": count, "skipped": skipped}


def search_snapshot(snapshot, query, limit):
    if not snapshot["chunks"]:
        return []
    allowed = {
        "must": [
            {"key": key, "match": {"value": value}}
            for key, value in (
                ("snapshot_id", str(snapshot["id"])),
                ("project_id", snapshot["project_id"]),
                ("sha", snapshot["sha"]),
            )
        ]
    }
    return hybrid_search(
        collection_for(snapshot["model"]),
        snapshot["model"],
        allowed,
        query,
        limit,
        fields=HIT_FIELDS,
        instruction="Retrieve source code definitions and implementation relevant to the developer's question.",
    )
