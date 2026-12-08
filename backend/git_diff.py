import os
import re
import selectors
import subprocess
import time
from contextlib import nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory, TemporaryFile

from fastapi import HTTPException

MAX_OUTPUT = 2 * 1024 * 1024
MAX_FILES = 400
READ_ERROR = "Не удалось прочитать Git-репозиторий на Mac."


def repository_path(source: str) -> Path:
    if any(ord(char) < 32 for char in source) or not source.startswith(("/", "~/")):
        raise HTTPException(422, "Укажите полный путь к папке Git-репозитория на Mac.")
    try:
        path = Path(source).expanduser().resolve()
        if not (path / ".git").exists():
            raise HTTPException(
                422, "Укажите корневую папку локального Git-репозитория."
            )
        return path
    except (OSError, RuntimeError) as exc:
        raise HTTPException(422, READ_ERROR) from exc


def git(
    git_dir: Path,
    *args: str,
    failure: str = READ_ERROR,
    input_data: bytes | None = None,
    max_output: int = MAX_OUTPUT,
    overflow: str = "Изменения или список веток превышают 2 МиБ.",
) -> bytes:
    # These plumbing commands need no credentials, user config, hooks or transport.
    env = {
        "PATH": "/usr/bin:/bin",
        "LC_ALL": "C",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_ATTR_NOSYSTEM": "1",
        "GIT_ALLOW_PROTOCOL": "",
        "GIT_NO_LAZY_FETCH": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }
    cmd = [
        "/usr/bin/git",
        "--no-pager",
        "--no-optional-locks",
        "--no-replace-objects",
        f"--git-dir={git_dir}",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.quotePath=false",
        *args,
    ]
    try:
        # Preload stdin so bounded stdout reading cannot deadlock with a full input pipe.
        with (
            TemporaryFile()
            if input_data is not None
            else nullcontext(subprocess.DEVNULL)
        ) as stdin:
            if input_data is not None:
                stdin.write(input_data)
                stdin.seek(0)
            with subprocess.Popen(
                cmd,
                env=env,
                stdin=stdin,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            ) as process:
                try:
                    output = bytearray()
                    deadline = time.monotonic() + 10
                    with selectors.DefaultSelector() as selector:
                        selector.register(process.stdout, selectors.EVENT_READ)
                        while selector.select(max(0, deadline - time.monotonic())):
                            chunk = os.read(process.stdout.fileno(), 65536)
                            if not chunk:
                                if process.wait(
                                    timeout=max(0, deadline - time.monotonic())
                                ):
                                    raise HTTPException(422, failure)
                                return bytes(output)
                            output.extend(chunk)
                            if len(output) > max_output:
                                raise HTTPException(413, overflow)
                            if time.monotonic() >= deadline:
                                break
                finally:
                    if process.poll() is None:
                        process.kill()
    except OSError as exc:
        raise HTTPException(422, failure) from exc
    except subprocess.TimeoutExpired:
        pass
    raise HTTPException(408, "Git не успел прочитать репозиторий за 10 секунд.")


def branch_refs(path: Path) -> dict[str, tuple[str, bool]]:
    output = git(
        path / ".git",
        "for-each-ref",
        "--sort=refname",
        "--format=%(refname)%09%(HEAD)%09%(symref)%09%(objectname)",
        "refs/heads",
        "refs/remotes",
    )
    refs = {}
    for line in output.split(b"\n"):
        if line:
            ref, head, symbolic, sha = line.split(b"\t")
            if not symbolic:
                # Use full, exact refs from Git. Never pass user input as a revision.
                try:
                    name = ref.decode("utf-8")
                except UnicodeDecodeError:
                    continue
                refs[name] = (sha.decode("ascii"), head == b"*")
    return refs


def decode_path(value: bytes) -> str:
    try:
        return value.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(
            422, "В сравнении есть имя файла с кодировкой, отличной от UTF-8."
        ) from exc


def diff_files(output: bytes) -> list:
    if not output:
        return []
    # Git emits all --raw entries, then all --numstat entries, then unified patches.
    # NUL delimiters keep tabs and newlines in filenames separate from field markers.
    metadata, _, patches = output.partition(b"\0\0")
    fields = iter(metadata.split(b"\0"))
    sections = iter(re.split(rb"(?m)(?=^diff --git )", patches)[1:])
    files = []
    field = next(fields)
    while field.startswith(b":"):
        status = field.rsplit(b" ", 1)[1][:1].decode("ascii")
        path = decode_path(next(fields))
        item = {"path": path, "status": status}
        if status == "R":
            item["old_path"] = path
            item["path"] = decode_path(next(fields))
        files.append(item)
        if len(files) > MAX_FILES:
            raise HTTPException(
                413, f"В сравнении больше {MAX_FILES} изменённых файлов."
            )
        field = next(fields)
    for item in files:
        added, _, name = field.split(b"\t", 2)
        if not name:  # Rename numstat stores both names in subsequent NUL fields.
            next(fields)
            next(fields)
        patch = next(sections)
        if item["status"] == "T":  # A type change has a deletion and an addition.
            patch += next(sections)
        # Numstat can report a binary change even when the other half is text.
        item["binary"] = added == b"-" and not re.search(rb"(?m)^@@ ", patch)
        item["patch"] = patch.decode("utf-8", "replace")
        field = next(fields, b"")
    return files


def branch_diff(path: Path, base: str, head: str) -> dict:
    refs = branch_refs(path)
    if base not in refs or head not in refs:
        raise HTTPException(422, "Выберите существующие ветки из списка проекта.")
    base_sha, head_sha = refs[base][0], refs[head][0]
    common_dir = Path(
        os.fsdecode(
            git(
                path / ".git", "rev-parse", "--path-format=absolute", "--git-common-dir"
            ).removesuffix(b"\n")
        )
    )
    # Only the object database is shared. The temporary bare repository has its own
    # trusted config and index, so a dirty checkout or a repository-configured diff
    # driver, filter or promisor remote cannot affect the comparison.
    with TemporaryDirectory() as temp:
        scratch = Path(temp)
        fmt = "sha256" if len(head_sha) == 64 else "sha1"
        git(
            scratch,
            "init",
            "--quiet",
            "--bare",
            "--template=",
            f"--object-format={fmt}",
            str(scratch),
        )
        (scratch / "source-objects").symlink_to(
            common_dir / "objects", target_is_directory=True
        )
        (scratch / "objects/info/alternates").write_text(
            "../source-objects\n", encoding="ascii"
        )
        if (common_dir / "shallow").is_file():
            (scratch / "shallow").symlink_to(common_dir / "shallow")
        ancestor = (
            git(
                scratch,
                "merge-base",
                base_sha,
                head_sha,
                failure="Не удалось найти общего предка веток в локальной истории.",
            )
            .strip()
            .decode("ascii")
        )
        git(scratch, "read-tree", head_sha)
        # Git falls back to attributes in our head index when this worktree is empty.
        worktree = scratch / "empty-worktree"
        worktree.mkdir()
        output = git(
            scratch,
            f"--work-tree={worktree}",
            "diff",
            "--cached",
            "--raw",
            "--numstat",
            "-z",
            "--patch",
            "--find-renames",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--submodule=short",
            ancestor,
            "--",
        )
        return {
            "base": base,
            "head": head,
            "base_sha": base_sha,
            "head_sha": head_sha,
            "merge_base": ancestor,
            "files": diff_files(output),
        }
