import logging
from threading import Event, Thread

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row

from ..mac_client import mac_request
from ..telemetry import observe, record
from .snapshots import stage_snapshot

logger = logging.getLogger(__name__)
WORKER_LOCK = 1729463503


def index_snapshot(db, item):
    with observe("code.index", kind="chain", embedding_model=item["model"]) as span:
        stats = write_snapshot(db, item)
        record(span, output=stats)


def write_snapshot(db, item):
    snapshot = mac_request(
        "code/snapshot",
        {"source": item["source"], "sha": item["sha"]},
        timeout=35,
    )
    stats = stage_snapshot(
        item["id"], item["project_id"], item["sha"], item["model"], snapshot
    )
    db.execute(
        """UPDATE code_snapshots SET status='done', files=%(files)s, chunks=%(chunks)s,
                  skipped=%(skipped)s, finished_at=now() WHERE id=%(id)s""",
        {**stats, "id": item["id"]},
    )
    return stats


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
                        "UPDATE code_snapshots SET status='queued' WHERE status='indexing'"
                    )
                    while not stop.is_set():
                        item = db.execute(
                            """UPDATE code_snapshots c SET status='indexing' FROM projects p
                               WHERE p.id=c.project_id AND c.id=(
                                   SELECT id FROM code_snapshots WHERE status='queued' ORDER BY queued_at,id LIMIT 1
                               ) AND c.status='queued' RETURNING c.*,p.source"""
                        ).fetchone()
                        if not item:
                            stop.wait(1)
                            continue
                        try:
                            index_snapshot(db, item)
                        except psycopg.Error:
                            raise
                        except Exception as exc:
                            logger.exception("Ошибка индексации коммита")
                            error = str(
                                exc.detail if isinstance(exc, HTTPException) else exc
                            )
                            db.execute(
                                "UPDATE code_snapshots SET status='failed', error=%s, finished_at=now() WHERE id=%s",
                                (
                                    error.replace("\0", "")[:500]
                                    or "Не удалось проиндексировать код.",
                                    item["id"],
                                ),
                            )
        except Exception:
            logger.exception("Не удалось обработать очередь индексации кода")
        stop.wait(3)


def start_worker():
    stop = Event()
    thread = Thread(target=run, args=(stop,), name="code-index", daemon=True)
    thread.start()
    return stop, thread
