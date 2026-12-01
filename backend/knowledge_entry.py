from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, model_validator


def valid_entry_path(path: str) -> bool:
    return all(p and not p.startswith(".") and "\0" not in p for p in path.split("/"))


class RemovalTarget(BaseModel):
    kind: Literal["source", "folder", "document"]
    path: str

    @model_validator(mode="after")
    def check_path(self):
        valid = (
            self.path == "" if self.kind == "source" else valid_entry_path(self.path)
        )
        if not valid:
            raise HTTPException(422, "Недопустимый путь для удаления.")
        return self
