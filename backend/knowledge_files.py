import os
import re
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .knowledge_entry import RemovalTarget, valid_entry_path

router = APIRouter(prefix="/knowledge")
TEXT = {".md", ".markdown", ".txt"}
SUPPORTED = TEXT | {".pdf"}


class Source(BaseModel):
    root: str
    excluded: list[str] = []


class Document(Source):
    path: str


class Search(Source):
    query: str


class NewEntry(Document):
    text: str | None = None


class TrashEntry(RemovalTarget, Source):
    pass


def directory(source: Source) -> Path:
    root = Path(source.root)
    if not root.is_absolute() or not root.is_dir() or root.resolve() != root:
        raise HTTPException(404, "Подключённая папка недоступна на Mac.")
    return root


def entry_path(source: Document | TrashEntry) -> Path:
    root = directory(source)
    if not valid_entry_path(source.path):
        raise HTTPException(422, "Недопустимый путь внутри папки.")
    path = root / source.path
    if path.resolve() != path or any(
        source.path == hidden or source.path.startswith(hidden + "/")
        for hidden in source.excluded
    ):
        raise HTTPException(404, "Объект недоступен в Базе знаний.")
    return path


def walk(source: Source):
    root = directory(source)
    excluded = set(source.excluded)

    def on_error(error):
        if Path(error.filename) == root:
            raise HTTPException(403, "Нет доступа к подключённой папке.")

    for folder, dirs, names in os.walk(root, onerror=on_error):
        current = Path(folder)
        relative = current.relative_to(root)
        parent = "" if current == root else str(relative)
        dirs[:] = sorted(
            (
                n
                for n in dirs
                if not n.startswith(".")
                and str(relative / n) not in excluded
                and not (current / n).is_symlink()
            ),
            key=str.casefold,
        )
        files = []
        for name in sorted(names, key=str.casefold):
            file = current / name
            if (
                not name.startswith(".")
                and file.suffix.lower() in SUPPORTED
                and str(relative / name) not in excluded
                and not file.is_symlink()
                and file.is_file()
            ):
                files.append(name)
        yield current, parent, dirs, files


@router.post("/tree")
def tree(source: Source):
    return {
        parent: {"folders": dirs.copy(), "documents": files}
        for _, parent, dirs, files in walk(source)
    }


def paragraphs(path: Path):
    try:
        return re.split(r"\n\s*\n", path.read_text(encoding="utf-8-sig"))
    except UnicodeError as exc:
        raise HTTPException(422, "Документ должен быть в кодировке UTF-8.") from exc
    except OSError as exc:
        raise HTTPException(404, "Не удалось прочитать документ на Mac.") from exc


@router.post("/document")
def read_document(doc: Document):
    path = entry_path(doc)
    if path.suffix.lower() not in SUPPORTED or not path.is_file():
        raise HTTPException(404, "Документ не найден.")
    if path.suffix.lower() == ".pdf":
        return FileResponse(path, media_type="application/pdf")
    return {"parts": paragraphs(path)}


@router.post("/search")
def search_documents(source: Search):
    query = source.query.strip().casefold()
    hits = []
    for current, parent, _, files in walk(source):
        for name in files:
            matched_name = query in name.casefold()
            index, snippet = None, ""
            if query and Path(name).suffix.lower() in TEXT:
                try:
                    parts = paragraphs(current / name)
                except HTTPException:
                    parts = []
                for i, part in enumerate(parts):
                    if query in part.casefold():
                        index, snippet = i, part[:160]
                        break
            if matched_name or index is not None:
                hits.append(
                    {
                        "path": str(Path(parent) / name),
                        "index": index,
                        "snippet": snippet,
                    }
                )
    return hits


@router.post("/create")
def create_entry(entry: NewEntry):
    path = entry_path(entry)
    if entry.text is not None and path.suffix.lower() not in TEXT:
        raise HTTPException(422, "Для нового документа выберите Markdown или TXT.")
    try:
        if entry.text is None:
            path.mkdir()
        else:
            with path.open("x", encoding="utf-8") as file:
                file.write(entry.text)
    except FileExistsError as exc:
        raise HTTPException(
            409, "Файл или папка с таким названием уже есть на Mac."
        ) from exc
    except OSError as exc:
        raise HTTPException(422, "Не удалось создать файл или папку на Mac.") from exc
    return {"path": entry.path}


@router.post("/trash")
def trash_entry(entry: TrashEntry):
    path = directory(entry) if entry.kind == "source" else entry_path(entry)
    if entry.kind == "document":
        if not path.is_file() or path.suffix.lower() not in SUPPORTED:
            raise HTTPException(409, "Выбранный документ недоступен на Mac.")
    elif (
        not path.is_dir()
        or path.is_mount()
        or path in (Path.home(), *Path.home().parents)
    ):
        raise HTTPException(409, "Эту папку нельзя переместить в Корзину.")
    script = """
        ObjC.import('Foundation')
        function run(argv) {
            const url = $.NSURL.fileURLWithPath(argv[0])
            if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null))
                throw Error('trash failed')
        }
    """
    try:
        subprocess.run(
            ["/usr/bin/osascript", "-l", "JavaScript", "-e", script, str(path)],
            capture_output=True,
            check=True,
            timeout=30,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(
            409, "Не удалось переместить объект в Корзину на Mac."
        ) from exc
    return {"path": entry.path}
