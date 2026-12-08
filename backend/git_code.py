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
