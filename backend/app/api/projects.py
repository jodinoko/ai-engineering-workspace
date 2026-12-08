import re
from pathlib import PurePosixPath
from typing import Annotated

import psycopg
from fastapi import APIRouter, Header, HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel, StringConstraints

from ..mac_client import mac_request

router = APIRouter(prefix="/api/projects")


class NewProject(BaseModel):
    source: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4096)
    ]
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""


@router.get("")
def list_projects():
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        return conn.execute(
            "SELECT id, name, source, kind FROM projects ORDER BY id"
        ).fetchall()


@router.post("", status_code=201)
def add_project(project: NewProject):
    source = project.source
    if re.fullmatch(
        r"(?:git@[\w.-]+:[^\s]+|(?:https?|ssh)://[^\s/]+/[^\s]+)", source, re.I
    ):
        source = source.rstrip("/")
        kind = "url"
        default_name = re.split("[/:]", source)[-1].removesuffix(".git")
    else:
        source = mac_request("inspect", {"source": source})["path"]
        default_name, kind = PurePosixPath(source).name, "local"

    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        row = conn.execute(
            """
            INSERT INTO projects (name, source, kind) VALUES (%s, %s, %s)
            ON CONFLICT (source) DO NOTHING RETURNING id, name, source, kind
            """,
            (project.name or default_name or source, source, kind),
        ).fetchone()
        if row is None:
            raise HTTPException(409, "Этот репозиторий уже есть в списке.")
        return row


@router.post("/pick-folder")
def pick_project_folder(x_workspace_action: Annotated[str, Header()]):
    if x_workspace_action != "pick-folder":
        raise HTTPException(403, "Откройте выбор папки из формы проекта.")
    return mac_request("pick", timeout=195)


@router.post("/from-folder")
def add_project_from_folder(x_workspace_action: Annotated[str, Header()]):
    path = pick_project_folder(x_workspace_action)["path"]
    if path is not None:
        return add_project(NewProject(source=path))
    return None


def local_source(project_id: int) -> str:
    with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
        project = conn.execute(
            "SELECT kind, source FROM projects WHERE id = %s", (project_id,)
        ).fetchone()
    if project is None:
        raise HTTPException(404, "Проект не найден.")
    if project["kind"] != "local":
        raise HTTPException(
            422, "Для работы с ветками подключите локальную копию репозитория."
        )
    return project["source"]


@router.get("/{project_id}/branches")
def project_branches(project_id: int):
    return mac_request("inspect", {"source": local_source(project_id)})["branches"]


@router.get("/{project_id}/diff")
def project_diff(project_id: int, base: str, head: str):
    return mac_request(
        "diff",
        {"source": local_source(project_id), "base": base, "head": head},
        timeout=65,
    )
