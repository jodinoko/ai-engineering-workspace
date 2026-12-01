import psycopg
from fastapi import APIRouter

from ..schemas.model_settings import MODELS, ModelAssignments

router = APIRouter(prefix="/api/settings/models")


@router.get("")
def get_model_settings():
    with psycopg.connect(connect_timeout=5) as conn:
        assignments = dict(conn.execute("SELECT role, model FROM model_assignments"))
    return {
        "models": [
            {"id": model, "provider": provider, "kind": kind}
            for model, (provider, kind) in MODELS.items()
        ],
        "assignments": assignments,
    }


@router.put("")
def save_model_assignments(assignments: ModelAssignments) -> ModelAssignments:
    with psycopg.connect(connect_timeout=5) as conn, conn.cursor() as cursor:
        cursor.executemany(
            """
            INSERT INTO model_assignments (role, provider, model) VALUES (%s, %s, %s)
            ON CONFLICT (role) DO UPDATE SET provider = EXCLUDED.provider, model = EXCLUDED.model
            """,
            [
                (role, MODELS[model][0], model)
                for role, model in assignments.model_dump().items()
            ],
        )
    return assignments
