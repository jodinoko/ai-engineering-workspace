import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException


def open_mac_response(operation: str, data: dict | None = None, *, timeout: int = 15):
    request = Request(
        os.environ["MAC_PROJECTS_URL"] + "/" + operation,
        data=json.dumps(data or {}).encode(),
        headers={
            "Content-Type": "application/json",
            "X-Workspace-Token": os.environ["MAC_PROJECTS_TOKEN"],
        },
    )
    try:
        return urlopen(request, timeout=timeout)
    except HTTPError as exc:
        if exc.code in (403, 404, 408, 409, 413, 422, 503):
            raise HTTPException(exc.code, json.load(exc)["detail"]) from exc
        raise HTTPException(
            502, "Проверьте настройки локального сервиса проектов на Mac."
        ) from exc
    except (TimeoutError, URLError, OSError) as exc:
        raise HTTPException(
            503, "Сервис проектов на Mac недоступен. Запустите sh scripts/start.sh."
        ) from exc


def mac_request(operation: str, data: dict | None = None, *, timeout: int = 15):
    with open_mac_response(operation, data, timeout=timeout) as response:
        return json.load(response)
