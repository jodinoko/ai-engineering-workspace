import json
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def request_json(
    service, method, url, data=None, *, timeout=60, ignore_status=None, headers=None
):
    request = Request(
        url,
        method=method,
        data=json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
        if data is not None
        else None,
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            result = json.load(response)
    except HTTPError as exc:
        exc.close()
        if exc.code == ignore_status:
            return None
        raise RuntimeError(
            f"Ошибка HTTP {exc.code} при обращении к {service}."
        ) from exc
    except (TimeoutError, URLError, OSError) as exc:
        raise RuntimeError(f"Сервис {service} недоступен.") from exc
    except ValueError as exc:
        raise RuntimeError(f"Некорректный ответ от {service}.") from exc
    if not isinstance(result, dict):
        raise RuntimeError(f"Некорректный ответ от {service}.")
    return result
