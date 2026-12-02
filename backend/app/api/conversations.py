from uuid import UUID

import psycopg
from fastapi import APIRouter, HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from .chat import ChatRequest, Question, Turn, chat
from .search import Scope

router = APIRouter(prefix="/api/knowledge/chats")
INTERRUPTED = "Ответ прервался. Можно повторить запрос."


class NewTurn(BaseModel):
    id: UUID
    question: Question
    scope: Scope | None = None


@router.get("")
def list_chats():
    with psycopg.connect(row_factory=dict_row) as db:
        return db.execute(
            "SELECT id, scope, source_name, title, updated_at FROM chat_sessions ORDER BY updated_at DESC, id"
        ).fetchall()


def stored_turn(row, running=False):
    if row["reply"] is not None:
        return {"id": row["id"], "question": row["question"], **row["reply"]}
    return {
        "id": row["id"],
        "question": row["question"],
        "pending": running and not row["error"],
        "error": row["error"] or (None if running else INTERRUPTED),
    }


@router.get("/{session_id}")
def get_chat(session_id: UUID):
    with psycopg.connect(row_factory=dict_row) as db:
        if not db.execute(
            "SELECT 1 FROM chat_sessions WHERE id=%s", (session_id,)
        ).fetchone():
            raise HTTPException(404, "Диалог не найден.")
        idle = db.execute(
            "SELECT pg_try_advisory_xact_lock(hashtextextended(%s, 731)) AS idle",
            (str(session_id),),
        ).fetchone()["idle"]
        rows = db.execute(
            "SELECT id, question, reply, error FROM chat_turns WHERE session_id=%s ORDER BY position",
            (session_id,),
        )
        return {"turns": [stored_turn(row, not idle) for row in rows]}


def record_question(db, session_id, turn):
    scope = turn.scope.model_dump() if turn.scope else None
    session = db.execute(
        "SELECT scope FROM chat_sessions WHERE id=%s", (session_id,)
    ).fetchone()
    if session is None:
        name = None
        if turn.scope:
            source = db.execute(
                "SELECT name FROM knowledge_sources WHERE id=%s",
                (turn.scope.source_id,),
            ).fetchone()
            if source is None:
                raise HTTPException(404, "Источник чата отключён от Базы знаний.")
            name = source["name"]
        db.execute(
            "INSERT INTO chat_sessions(id, scope, source_name, title) VALUES (%s,%s,%s,%s)",
            (session_id, Jsonb(scope) if scope else None, name, turn.question),
        )
    elif session["scope"] != scope:
        raise HTTPException(409, "Выбран другой источник диалога.")
    row = db.execute(
        "SELECT id, position, question, reply, error FROM chat_turns WHERE session_id=%s AND id=%s",
        (session_id, turn.id),
    ).fetchone()
    if row and row["question"] != turn.question:
        raise HTTPException(409, "Этот запрос уже сохранён с другим текстом.")
    if row and row["reply"] is not None:
        return row
    db.execute(
        "UPDATE chat_turns SET error=%s WHERE session_id=%s AND id<>%s AND reply IS NULL AND error IS NULL",
        (INTERRUPTED, session_id, turn.id),
    )
    return db.execute(
        """INSERT INTO chat_turns(session_id, id, question) VALUES (%s,%s,%s)
           ON CONFLICT (session_id,id) DO UPDATE SET error=NULL
           RETURNING id, position, question, reply, error""",
        (session_id, turn.id, turn.question),
    ).fetchone()


@router.post("/{session_id}/turns")
def send_turn(session_id: UUID, turn: NewTurn):
    # Keep one generation per conversation, including across backend processes.
    # Closing the connection releases the lock even after an interrupted generation.
    with psycopg.connect(autocommit=True, row_factory=dict_row) as db:
        db.execute("SET lock_timeout = '1s'")
        try:
            db.execute(
                "SELECT pg_advisory_lock(hashtextextended(%s, 731))", (str(session_id),)
            )
        except psycopg.errors.LockNotAvailable:
            raise HTTPException(409, "В этом диалоге уже готовится ответ.") from None
        with db.transaction():
            row = record_question(db, session_id, turn)
            if row["reply"] is not None:
                return stored_turn(row)
            db.execute(
                "UPDATE chat_sessions SET updated_at=now() WHERE id=%s", (session_id,)
            )
        previous = db.execute(
            """SELECT question, left(reply->>'answer',2000) AS answer FROM chat_turns
               WHERE session_id=%s AND position<%s AND reply->>'model' IS NOT NULL
               ORDER BY position DESC LIMIT 3""",
            (session_id, row["position"]),
        ).fetchall()
        try:
            reply = chat(
                ChatRequest(
                    question=turn.question,
                    scope=turn.scope,
                    history=[Turn(**item) for item in reversed(previous)],
                )
            )
        except HTTPException as exc:
            db.execute(
                "UPDATE chat_turns SET error=%s WHERE session_id=%s AND id=%s",
                (str(exc.detail), session_id, turn.id),
            )
            raise
        db.execute(
            "UPDATE chat_turns SET reply=%s WHERE session_id=%s AND id=%s",
            (Jsonb(reply), session_id, turn.id),
        )
        return {"id": turn.id, "question": turn.question, **reply}
