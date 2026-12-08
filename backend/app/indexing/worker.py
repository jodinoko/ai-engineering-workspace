import hashlib
import logging
from threading import Event, Thread

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

from ..api.knowledge import source_data
from ..mac_client import mac_request, open_mac_response
from .catalog import PIPELINE
from .vectors import collection_name, purge_versions, stage_document

logger = logging.getLogger(__name__)
# A PostgreSQL session lock covers recovery, staging and cleanup across backend processes.
WORKER_LOCK = 1729463501


def remember_cleanup(db, source_id, path, collection):
    db.execute(
        """INSERT INTO knowledge_index_cleanup (source_id,path,collection) VALUES (%s,%s,%s)
           ON CONFLICT (source_id,path,collection) DO UPDATE SET retry_at = now()""",
        (source_id, path, collection),
    )


def index_item(db, item):
    source_id, path, model = item["source_id"], item["path"], item["model"]
    document = {**source_data(source_id), "path": path}
    with open_mac_response("knowledge/raw", document, timeout=90) as response:
        if PIPELINE + ":" + response.headers["X-Document-Version"] != item["signature"]:
            raise ValueError("Файл изменился. Запустите индексацию ещё раз.")
        raw = response.read()
    version = PIPELINE + "-" + hashlib.sha256(raw).hexdigest()
    collection = collection_name(model)
    previous = db.execute(
        "SELECT version,collection FROM knowledge_index_documents WHERE source_id=%s AND path=%s",
        (source_id, path),
    ).fetchone()
    if not previous or (previous["version"], previous["collection"]) != (
        version,
        collection,
    ):
        # Record intent before the first vector write, including writes interrupted by a restart.
        remember_cleanup(db, source_id, path, collection)
        stage_document(source_id, path, model, version, raw)
    observed = mac_request("knowledge/version", document)["version"]
    if PIPELINE + ":" + observed != item["signature"]:
        raise ValueError("Файл изменился во время индексации. Запустите её ещё раз.")
    with db.transaction():
        if not db.execute(
            "SELECT id FROM knowledge_sources WHERE id=%s FOR UPDATE", (source_id,)
        ).fetchone():
            raise ValueError("Папка отключена от Базы знаний.")
        completed = db.execute(
            "UPDATE knowledge_index_items SET status='done' WHERE id=%s AND status='running'",
            (item["id"],),
        )
        if not completed.rowcount:
            return  # The document was removed while embeddings were being generated.
        db.execute(
            """INSERT INTO knowledge_index_documents(source_id,path,signature,model,version,collection)
               VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (source_id,path) DO UPDATE SET
               signature=excluded.signature, model=excluded.model, version=excluded.version, collection=excluded.collection""",
            (source_id, path, item["signature"], model, version, collection),
        )
        if previous and previous["collection"] != collection:
            remember_cleanup(db, source_id, path, previous["collection"])


def clean_one(db):
    with db.transaction():
        row = db.execute(
            """SELECT c.source_id,c.path,c.collection,i.version AS keep_version
               FROM knowledge_index_cleanup c
               LEFT JOIN knowledge_index_documents i USING (source_id,path,collection)
               WHERE c.retry_at <= now() AND NOT EXISTS (
                   SELECT 1 FROM branch_review_documents d JOIN branch_reviews r ON r.id=d.review_id
                   WHERE (d.source_id,d.path,d.collection)=(c.source_id,c.path,c.collection)
                     AND r.status IN ('queued','reviewing') AND r.passages IS NULL
               ) ORDER BY c.retry_at LIMIT 1 FOR UPDATE OF c"""
        ).fetchone()
        if not row:
            return False
        key = (row["source_id"], row["path"], row["collection"])
        try:
            purge_versions(
                row["collection"],
                row["source_id"],
                row["path"],
                row["keep_version"],
            )
        except RuntimeError:
            logger.warning("Повторная очистка индекса отложена.", exc_info=True)
            db.execute(
                """UPDATE knowledge_index_cleanup SET retry_at=now()+interval '30 seconds'
                   WHERE source_id=%s AND path=%s AND collection=%s""",
                key,
            )
        else:
            db.execute(
                "DELETE FROM knowledge_index_cleanup WHERE source_id=%s AND path=%s AND collection=%s",
                key,
            )
    return True


def run(stop):
    while not stop.is_set():
        try:
            with psycopg.connect(
                connect_timeout=5, row_factory=dict_row, autocommit=True
            ) as db:
                if db.execute(
                    "SELECT pg_try_advisory_lock(%s) AS acquired", (WORKER_LOCK,)
                ).fetchone()["acquired"]:
                    db.execute(
                        "UPDATE knowledge_index_items SET status='queued' WHERE status='running'"
                    )
                    while not stop.is_set():
                        cleaned = clean_one(db)
                        item = db.execute(
                            """UPDATE knowledge_index_items SET status='running' WHERE id=(
                               SELECT id FROM knowledge_index_items WHERE status='queued' ORDER BY id LIMIT 1)
                               AND status='queued' RETURNING *"""
                        ).fetchone()
                        if item:
                            try:
                                index_item(db, item)
                            except Exception as exc:
                                logger.exception(
                                    "Ошибка индексации задания %s", item["id"]
                                )
                                detail = (
                                    exc.detail
                                    if isinstance(exc, HTTPException)
                                    else str(exc)
                                )
                                db.execute(
                                    "UPDATE knowledge_index_items SET status='failed',error=%s WHERE id=%s AND status='running'",
                                    (
                                        detail[:500] or "Не удалось обработать файл.",
                                        item["id"],
                                    ),
                                )
                        elif not cleaned:
                            stop.wait(1)
        except Exception:
            logger.exception("Не удалось продолжить обработку очереди индексации")
        stop.wait(3)


def start_worker():
    stop = Event()
    thread = Thread(target=run, args=(stop,), name="knowledge-index", daemon=True)
    thread.start()
    return stop, thread
