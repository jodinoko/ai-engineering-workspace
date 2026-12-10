import os
import secrets
import subprocess
from pathlib import Path
from threading import Lock
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from .git_code import (
    SHA_PATTERN,
    branch_commit,
    code_snapshot,
    commit_file,
    directory_entries,
)
from .git_diff import branch_diff, branch_refs, repository_path
from .knowledge_files import router as knowledge_router

token = os.environ["MAC_PROJECTS_TOKEN"]
picker = Lock()


def authenticate(x_workspace_token: str = Header(default="")):
    if not token or not secrets.compare_digest(
        x_workspace_token.encode(), token.encode()
    ):
        raise HTTPException(403, "Нет доступа к локальному сервису проектов.")


app = FastAPI(
    dependencies=[Depends(authenticate)],
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
app.include_router(knowledge_router)


class Repository(BaseModel):
    source: str = Field(min_length=1, max_length=4096)


class BranchComparison(Repository):
    base: str = Field(min_length=1, max_length=4096)
    head: str = Field(min_length=1, max_length=4096)


class BranchRevision(Repository):
    branch: str = Field(min_length=1, max_length=4096)


class CodeSnapshot(Repository):
    sha: str = Field(pattern=SHA_PATTERN)


class TreeLocation(CodeSnapshot):
    path: str = Field(default="", max_length=4096)


def registered_path(source: str) -> Path:
    path = repository_path(source)
    if str(path) != source:
        raise HTTPException(422, "Путь к подключённому репозиторию изменился.")
    return path


@app.post("/code/revision")
def repository_revision(request: BranchRevision):
    return {"sha": branch_commit(registered_path(request.source), request.branch)}


@app.post("/code/snapshot")
def repository_snapshot(request: CodeSnapshot):
    return code_snapshot(registered_path(request.source), request.sha)


@app.post("/code/tree")
def repository_tree(request: TreeLocation):
    return {
        "sha": request.sha,
        "entries": directory_entries(
            registered_path(request.source), request.sha, request.path
        ),
    }


@app.post("/code/file")
def repository_file(request: TreeLocation):
    return commit_file(registered_path(request.source), request.sha, request.path)


@app.post("/inspect")
def inspect_repository(repository: Repository):
    path = repository_path(repository.source)
    branches = []
    for ref, (sha, current) in branch_refs(path).items():
        _, group, name = ref.split("/", 2)
        branches.append(
            {"name": name, "remote": group == "remotes", "current": current, "sha": sha}
        )
    return {"path": str(path), "branches": branches}


@app.post("/diff")
def repository_diff(comparison: BranchComparison):
    return branch_diff(
        registered_path(comparison.source), comparison.base, comparison.head
    )


@app.post("/pick")
def pick_folder(purpose: Literal["git", "knowledge"] = "git"):
    if not picker.acquire(blocking=False):
        raise HTTPException(409, "Окно выбора папки уже открыто на Mac.")
    script = """
        ObjC.import('AppKit')
        function run(argv) {
            const app = $.NSApplication.sharedApplication
            app.setActivationPolicy($.NSApplicationActivationPolicyAccessory)
            const panel = $.NSOpenPanel.openPanel
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.allowsMultipleSelection = false
            panel.message = argv[0]
            app.activateIgnoringOtherApps(true)
            return Number(panel.runModal) === 1 ? ObjC.unwrap(panel.URL.path) : ""
        }
    """
    prompt = (
        "Выберите папку с документами"
        if purpose == "knowledge"
        else "Выберите папку Git-репозитория"
    )
    try:
        result = subprocess.run(
            ["/usr/bin/osascript", "-l", "JavaScript", "-e", script, prompt],
            capture_output=True,
            text=True,
            timeout=180,
            check=True,
        )
        selected = result.stdout.removesuffix("\n")
        return {"path": str(Path(selected).resolve()) if selected else None}
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(
            408, "Время выбора папки истекло. Откройте окно ещё раз."
        ) from exc
    except (OSError, subprocess.CalledProcessError) as exc:
        raise HTTPException(
            503, "Не удалось открыть окно выбора папки на Mac."
        ) from exc
    finally:
        picker.release()
