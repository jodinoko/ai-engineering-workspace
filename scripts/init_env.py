import fcntl
import os
from pathlib import Path
from secrets import token_hex

root = Path(__file__).resolve().parents[1]
template = (root / ".env.example").read_text().splitlines()

with os.fdopen(os.open(root / ".env", os.O_RDWR | os.O_CREAT, 0o600), "r+") as env:
    fcntl.flock(env, fcntl.LOCK_EX)
    original = env.read()
    lines = original.splitlines()
    indexes = {line.partition("=")[0]: i for i, line in enumerate(lines) if "=" in line}

    for default in template:
        key, separator, _ = default.partition("=")
        if not separator or default.startswith("#"):
            continue
        index = indexes.get(key)
        if index is None:
            lines.append(default.replace("<random>", token_hex(32)))
        elif lines[index] == f"{key}=" or "<random>" in lines[index]:
            lines[index] = default.replace("<random>", token_hex(32))

    updated = "\n".join(lines) + "\n"
    if updated != original:
        env.seek(0)
        env.write(updated)
        env.truncate()
