import logging
from collections import defaultdict
from itertools import zip_longest
from threading import Event, Thread
from typing import TypedDict

import psycopg
from fastapi import HTTPException
from langgraph.graph import END, START, StateGraph
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from ..indexing.vectors import search_chunks
from ..telemetry import observe, record
from .inference import changed_lines, review_diff, validate_diff

logger = logging.getLogger(__name__)
WORKER_LOCK = 1729463502
PASSAGE_LIMIT = 4


class Run(TypedDict):
    next_stage: str


def retrieve(diff, documents):
    groups = defaultdict(list)
    for doc in documents:
        groups[doc["collection"], doc["model"]].append(doc)
    if not groups:
        return {}
    result = {}
    for file in diff["files"]:
        lines = list(changed_lines(file))
        if not lines:
            continue
        changed = "\n".join(lines)[:1600]
        query = f"Правила разработки для файла {file['path'][:400]}\n{changed}"
        ranked = [
            search_chunks(collection, model, docs, query, PASSAGE_LIMIT)
            for (collection, model), docs in groups.items()
        ]
        result[file["path"]] = [
            passage
            for row in zip_longest(*ranked)
            for passage in row
            if passage is not None
        ][:PASSAGE_LIMIT]
    return result


def run_review(db, review_id, status):
    with observe("branch.review", kind="chain", resumed=status != "queued") as span:
        findings = run_graph(db, review_id, status)
        record(
            span,
            output={
                "findings": len(findings),
                "confirmed": sum(
                    finding.get("verdict") == "confirmed" for finding in findings
                ),
            },
        )


def run_graph(db, review_id, status):
    # The DB stores each stage's output before the next stage begins. Restarting
    # the worker resumes validation without replacing the saved draft findings.
    row = db.execute(
        "SELECT * FROM branch_reviews WHERE id=%s", (review_id,)
    ).fetchone()

    def assignment(role):
        return {"provider": row[f"{role}_provider"], "model": row[role]}

    def analyze(state):
        db.execute(
            "UPDATE branch_reviews SET status='reviewing' WHERE id=%s", (review_id,)
        )
        passages = row["passages"]
        if passages is None:
            documents = db.execute(
                """SELECT source_id,path,version,model,collection FROM branch_review_documents
                   WHERE review_id=%s ORDER BY source_id,path""",
                (review_id,),
            ).fetchall()
            with observe(
                "review.retrieve-guidelines", kind="retriever", documents=len(documents)
            ) as span:
                passages = retrieve(row["diff"], documents)
                record(span, output={"passages": sum(map(len, passages.values()))})
            db.execute(
                "UPDATE branch_reviews SET passages=%s WHERE id=%s",
                (Jsonb(passages), review_id),
            )
        with observe(
            "review.reviewer", kind="agent", provider=row["reviewer_provider"]
        ) as span:
            findings = review_diff(
                row["diff"], passages, assignment("reviewer"), row["focus"]
            )
            record(span, output={"findings": len(findings)})
        db.execute(
            "UPDATE branch_reviews SET status='validating',findings=%s WHERE id=%s",
            (Jsonb(findings), review_id),
        )
        return {"next_stage": "validate"}

    def validate(state):
        findings = db.execute(
            "SELECT findings FROM branch_reviews WHERE id=%s", (review_id,)
        ).fetchone()["findings"]
        with observe(
            "review.validator", kind="agent", provider=row["validator_provider"]
        ) as span:
            validated = validate_diff(row["diff"], findings, assignment("validator"))
            record(
                span,
                output={
                    "confirmed": sum(
                        item["verdict"] == "confirmed" for item in validated
                    ),
                    "rejected": sum(
                        item["verdict"] == "rejected" for item in validated
                    ),
                },
            )
        db.execute(
            "UPDATE branch_reviews SET status='done',findings=%s WHERE id=%s",
            (Jsonb(validated), review_id),
        )
        return {"next_stage": "done"}

    graph = StateGraph(Run)
    graph.add_node("analyze", analyze)
    graph.add_node("validate", validate)
    graph.add_conditional_edges(
        START, lambda state: state["next_stage"], ["analyze", "validate"]
    )
    graph.add_edge("analyze", "validate")
    graph.add_edge("validate", END)
    graph.compile().invoke(
        {
            "next_stage": "validate" if status == "validating" else "analyze",
        }
    )
    return db.execute(
        "SELECT findings FROM branch_reviews WHERE id=%s", (review_id,)
    ).fetchone()["findings"]


def run(stop):
    while not stop.is_set():
        try:
            with psycopg.connect(
                connect_timeout=5, row_factory=dict_row, autocommit=True
            ) as db:
                if db.execute(
                    "SELECT pg_try_advisory_lock(%s) AS acquired", (WORKER_LOCK,)
                ).fetchone()["acquired"]:
                    while not stop.is_set():
                        item = db.execute(
                            """SELECT id,status FROM branch_reviews WHERE status IN ('queued','reviewing','validating')
                               ORDER BY created_at,id LIMIT 1"""
                        ).fetchone()
                        if not item:
                            stop.wait(1)
                            continue
                        try:
                            run_review(db, item["id"], item["status"])
                        except psycopg.Error:
                            # Leave durable stage intact so another connection can retry it.
                            raise
                        except Exception as exc:
                            logger.exception("Ошибка ревью %s", item["id"])
                            detail = str(
                                exc.detail if isinstance(exc, HTTPException) else exc
                            )
                            db.execute(
                                """UPDATE branch_reviews SET failed_stage=status, status='failed', error=%s
                                   WHERE id=%s AND status IN ('queued','reviewing','validating')""",
                                (
                                    detail.replace("\0", "")[:500]
                                    or "Не удалось выполнить ревью.",
                                    item["id"],
                                ),
                            )
        except Exception:
            logger.exception("Не удалось обработать очередь ревью")
        stop.wait(3)


def start_worker():
    stop = Event()
    thread = Thread(target=run, args=(stop,), name="branch-review", daemon=True)
    thread.start()
    return stop, thread
