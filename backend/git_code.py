import re
from pathlib import Path, PurePosixPath

from fastapi import HTTPException

from .git_diff import branch_refs, git

SHA_PATTERN = r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$"
MAX_FILES = 400
MAX_FILE_BYTES = 128 * 1024
MAX_TOTAL_BYTES = 4 * 1024 * 1024
SOURCE_EXT = frozenset(
    (
        ".py .pyi .js .jsx .ts .tsx .mjs .cjs .vue .svelte .go .rs .java .kt .kts .scala .cs .fs .vb "
        ".rb .php .swift .c .h .cc .cpp .hpp .sh .bash .zsh .ps1 .sql .graphql .gql .proto "
        ".lua .r .dart .ex .exs .erl .hrl .clj .cljs .html .css .scss .sass .less .tf .hcl"
    ).split()
)
SKIP_DIRS = {
    "node_modules",
    "vendor",
    "dist",
    "build",
    "coverage",
    "target",
    "__pycache__",
}


def branch_commit(path: Path, branch: str) -> str:
    ref = branch_refs(path).get(branch)
    if ref is None:
        raise HTTPException(422, "Выберите существующую ветку из списка проекта.")
    return ref[0]


def source_file(path: PurePosixPath) -> bool:
    if any(part.startswith(".") or part.casefold() in SKIP_DIRS for part in path.parts):
        return False
    return not path.name.casefold().endswith(
        (".min.js", ".min.css", ".generated.ts")
    ) and (
        path.suffix.casefold() in SOURCE_EXT
        or path.name in {"Dockerfile", "Makefile", "Rakefile", "Justfile"}
    )


def code_snapshot(path: Path, sha: str) -> dict:
    if not re.fullmatch(SHA_PATTERN, sha):
        raise HTTPException(422, "Недопустимый SHA коммита.")
    git_dir = path / ".git"
    if git(git_dir, "cat-file", "-t", sha).strip() != b"commit":
        raise HTTPException(422, "Объект не является коммитом.")
    tree = git(
        git_dir,
        "ls-tree",
        "-r",
        "-l",
        "--full-tree",
        "-z",
        sha,
        overflow="Список файлов коммита превышает лимит 2 МиБ.",
    )
    objects = {}
    entries = []
    skipped = total = 0
    for entry in tree.split(b"\0")[:-1]:
        meta, raw_path = entry.split(b"\t", 1)
        mode, kind, oid, raw_size = meta.split()
        if kind != b"blob" or mode not in (b"100644", b"100755"):
            skipped += 1
            continue
        try:
            name = raw_path.decode("utf-8")
        except UnicodeDecodeError:
            skipped += 1
            continue
        size = int(raw_size)
        if not source_file(PurePosixPath(name)) or not 0 < size <= MAX_FILE_BYTES:
            skipped += 1
            continue
        entries.append((name, oid))
        total += size
        if len(entries) > MAX_FILES or total > MAX_TOTAL_BYTES:
            raise HTTPException(
                413,
                "В коммите больше 400 файлов исходного кода или 4 МиБ текста для индексации.",
            )
        objects[oid] = size
    if not entries:
        return {"files": [], "skipped": skipped}

    raw = git(
        git_dir,
        "cat-file",
        "--batch",
        input_data=b"\n".join(objects) + b"\n",
        max_output=MAX_TOTAL_BYTES + 128 * MAX_FILES,
        overflow="Данные коммита превышают лимит индексации.",
    )
    content = {}
    offset = 0
    for oid, size in objects.items():
        header_end = raw.find(b"\n", offset)
        data_start = header_end + 1
        data_end = data_start + size
        header = oid + b" blob " + str(size).encode("ascii")
        if (
            header_end < 0
            or raw[offset:header_end] != header
            or raw[data_end : data_end + 1] != b"\n"
        ):
            raise HTTPException(422, "Не удалось прочитать содержимое коммита.")
        binary = raw[data_start:data_end]
        if b"\0" not in binary:
            try:
                content[oid] = binary.decode("utf-8-sig")
            except UnicodeDecodeError:
                pass
        offset = data_end + 1
    files = [
        {"path": name, "text": content[oid]} for name, oid in entries if oid in content
    ]
    return {"files": files, "skipped": skipped + len(entries) - len(files)}


MAX_BROWSE_BYTES = 256 * 1024
MAX_BROWSE_LINES = 12_000


def checked_location(sha: str, location: str, *, root: bool = False) -> list[str]:
    if not re.fullmatch(SHA_PATTERN, sha):
        raise HTTPException(422, "Недопустимый SHA коммита.")
    if root and not location:
        return []
    parts = location.split("/")
    if any(part in ("", ".", "..") or "\0" in part for part in parts):
        raise HTTPException(422, "Недопустимый путь внутри коммита.")
    return parts


def directory_entries(path: Path, sha: str, location: str) -> list[dict]:
    checked_location(sha, location, root=True)
    if git(path / ".git", "cat-file", "-t", sha).strip() != b"commit":
        raise HTTPException(422, "Объект не является коммитом.")
    # <sha>:<path> is an exact Git object lookup, not a filesystem path or pathspec.
    raw = git(
        path / ".git",
        "ls-tree",
        "-z",
        sha if not location else f"{sha}:{location}",
        failure="Папка или коммит недоступны в локальном репозитории.",
        overflow="Список файлов этой папки превышает 2 МиБ.",
    )
    kinds = {
        b"040000": "directory",
        b"100644": "file",
        b"100755": "file",
        b"120000": "symlink",
        b"160000": "submodule",
    }
    entries = []
    for entry in raw.split(b"\0")[:-1]:
        metadata, raw_name = entry.split(b"\t", 1)
        mode, _, _ = metadata.split()
        try:
            name = raw_name.decode("utf-8")
        except UnicodeDecodeError:
            continue
        entries.append({"name": name, "kind": kinds.get(mode, "other")})
    return sorted(
        entries,
        key=lambda entry: (entry["kind"] != "directory", entry["name"].casefold()),
    )


def commit_file(path: Path, sha: str, location: str) -> dict:
    parts = checked_location(sha, location)
    entries = directory_entries(path, sha, "/".join(parts[:-1]))
    entry = next((entry for entry in entries if entry["name"] == parts[-1]), None)
    if entry is None:
        raise HTTPException(404, "Файл не найден в выбранном коммите.")
    if entry["kind"] != "file":
        raise HTTPException(
            422, "Для просмотра доступен только обычный текстовый файл."
        )
    object_name = f"{sha}:{location}"
    git_dir = path / ".git"
    if int(git(git_dir, "cat-file", "-s", object_name)) > MAX_BROWSE_BYTES:
        raise HTTPException(413, "Файл превышает лимит просмотра 256 КиБ.")
    raw = git(git_dir, "cat-file", "blob", object_name, max_output=MAX_BROWSE_BYTES)
    try:
        if b"\0" in raw:
            raise ValueError
        text = raw.decode("utf-8-sig")
    except (UnicodeDecodeError, ValueError):
        raise HTTPException(422, "Файл двоичный или не в кодировке UTF-8.") from None
    if text.count("\n") >= MAX_BROWSE_LINES:
        raise HTTPException(413, "В файле слишком много строк для просмотра.")
    return {"sha": sha, "path": location, "text": text}
