import os
import secrets
import subprocess
from pathlib import Path
from threading import Lock
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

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


@app.post("/inspect")
def inspect_repository(repository: Repository):
    source = repository.source
    if any(ord(char) < 32 for char in source) or not source.startswith(("/", "~/")):
        raise HTTPException(422, "Укажите полный путь к папке Git-репозитория на Mac.")
    try:
        path = Path(source).expanduser().resolve()
        if not (path / ".git").exists():
            raise HTTPException(
                422, "Укажите корневую папку локального Git-репозитория."
            )
        result = subprocess.run(
            [
                "/usr/bin/git",
                "--no-optional-locks",
                "-C",
                str(path),
                f"--git-dir={path / '.git'}",
                f"--work-tree={path}",
                "for-each-ref",
                "--sort=refname",
                "--format=%(refname)%09%(HEAD)%09%(symref)",
                "refs/heads",
                "refs/remotes",
            ],
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            check=True,
        )
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        raise HTTPException(
            422, "Не удалось прочитать Git-репозиторий на Mac."
        ) from exc
    branches = []
    for line in result.stdout.splitlines():
        ref, head, symbolic = line.split("\t")
        if not symbolic:
            _, group, name = ref.split("/", 2)
            branches.append(
                {"name": name, "remote": group == "remotes", "current": head == "*"}
            )
    return {"path": str(path), "branches": branches}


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
