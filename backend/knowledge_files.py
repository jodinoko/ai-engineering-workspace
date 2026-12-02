import fcntl
import os
import re
import stat
import subprocess
from contextlib import contextmanager
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response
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


@contextmanager
def directory_fd(path: Path):
    flags = os.O_RDONLY | os.O_DIRECTORY
    if hasattr(os, "O_NOFOLLOW_ANY"):
        fd = os.open(path, flags | os.O_NOFOLLOW_ANY)
        components = ()
    else:
        flags |= os.O_NOFOLLOW
        fd = os.open(path.anchor, flags)
        components = path.parts[1:]
    try:
        for component in components:
            child = os.open(component, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def walk(source: Source):
    root = directory(source)
    excluded = set(source.excluded)

    def on_error(error):
        if error.filename == ".":
            raise HTTPException(403, "Нет доступа к подключённой папке.")

    try:
        with directory_fd(root) as root_fd:
            for folder, dirs, names, fd in os.fwalk(
                ".", dir_fd=root_fd, onerror=on_error, follow_symlinks=False
            ):
                relative = Path(folder)
                folders = []
                files = {}
                candidates = dirs + [
                    n for n in names if Path(n).suffix.lower() in SUPPORTED
                ]
                for name in sorted(candidates, key=str.casefold):
                    if name.startswith(".") or str(relative / name) in excluded:
                        continue
                    try:
                        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                    except FileNotFoundError:
                        continue
                    if stat.S_ISDIR(info.st_mode):
                        folders.append(name)
                    elif (
                        stat.S_ISREG(info.st_mode)
                        and Path(name).suffix.lower() in SUPPORTED
                    ):
                        files[name] = info
                dirs[:] = folders
                yield (
                    root / relative,
                    "" if folder == "." else str(relative),
                    dirs,
                    files,
                )
    except OSError as exc:
        raise HTTPException(403, "Не удалось прочитать подключённую папку.") from exc


@router.post("/tree")
def tree(source: Source):
    return {
        parent: {"folders": dirs.copy(), "documents": list(files)}
        for _, parent, dirs, files in walk(source)
    }


def version_signature(info: os.stat_result) -> str:
    return f"{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}"


@router.post("/manifest")
def document_manifest(source: Source):
    return {
        "documents": {
            str(Path(parent) / name): version_signature(info)
            for _, parent, _, files in walk(source)
            for name, info in files.items()
        }
    }


def exact_document_spelling(doc: Document, fd: int) -> bool:
    # Case-insensitive volumes can open an excluded path under another spelling.
    parts = Path(doc.path).parts
    if hasattr(fcntl, "F_GETPATH"):
        actual = fcntl.fcntl(fd, fcntl.F_GETPATH, bytes(1024))
        canonical = Path(os.fsdecode(actual.split(b"\0", 1)[0]))
        return canonical.parts[-len(parts) :] == parts
    parent = Path(doc.root)
    for component in parts:
        if component not in os.listdir(parent):
            return False
        parent /= component
    return True


@contextmanager
def open_document(doc: Document):
    path = entry_path(doc)
    if path.suffix.lower() not in SUPPORTED:
        raise HTTPException(404, "Документ не найден.")
    try:
        with directory_fd(path.parent) as parent:

            def open_regular(name, flags):
                return os.open(
                    name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent
                )

            with open(path.name, "rb", opener=open_regular) as file:
                info = os.fstat(file.fileno())
                if not stat.S_ISREG(info.st_mode):
                    raise HTTPException(404, "Документ не найден.")
                if doc.excluded and not exact_document_spelling(doc, file.fileno()):
                    raise HTTPException(404, "Объект недоступен в Базе знаний.")
                yield file, info
    except OSError as exc:
        raise HTTPException(404, "Не удалось прочитать документ на Mac.") from exc


@router.post("/version")
def document_version(doc: Document):
    with open_document(doc) as (_, info):
        return {"version": version_signature(info)}


@router.post("/raw")
def raw_document(doc: Document):
    with open_document(doc) as (file, info):
        version = version_signature(info)
        content = file.read(info.st_size)
        if len(content) != info.st_size or document_version(doc)["version"] != version:
            raise HTTPException(409, "Документ изменился во время чтения.")
    return Response(
        content,
        media_type="application/octet-stream",
        headers={"X-Document-Version": version},
    )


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
