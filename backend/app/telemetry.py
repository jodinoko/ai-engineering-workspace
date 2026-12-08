import logging
import os
from contextlib import contextmanager
from functools import lru_cache

from langfuse import Langfuse
from opentelemetry.sdk.trace import TracerProvider

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def client():
    url, public, secret = (
        os.getenv(key)
        for key in ("LANGFUSE_BASE_URL", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY")
    )
    if not (url and public and secret):
        return None  # Do not silently use the SDK's Cloud default.
    try:
        # Export only the spans created by this module, not global instrumentation.
        return Langfuse(
            base_url=url,
            public_key=public,
            secret_key=secret,
            timeout=3,
            tracer_provider=TracerProvider(),
        )
    except Exception:
        logger.warning(
            "Не удалось настроить Langfuse; приложение продолжит без трейсов."
        )
        return None


def record(observation, **fields):
    if observation is not None:
        try:
            observation.update(**fields)
        except Exception:
            logger.debug("Не удалось обновить наблюдение Langfuse.")


def record_usage(observation, inputs=None, outputs=None):
    usage = {
        k: v
        for k, v in {"input": inputs, "output": outputs}.items()
        if type(v) is int and v >= 0
    }
    if usage:
        record(observation, usage_details=usage)


@contextmanager
def observe(name, *, kind="span", model=None, **metadata):
    sdk = client()
    if sdk is None:
        yield None
        return
    try:
        active = sdk.start_as_current_observation(
            name=name,
            as_type=kind,
            model=model,
            metadata=metadata or None,
        )
        observation = active.__enter__()
    except Exception:
        logger.debug("Не удалось начать наблюдение Langfuse.")
        yield None
        return
    try:
        yield observation
    except BaseException as exc:
        # Do not export exception messages or stacks: they may contain paths or code.
        record(observation, level="ERROR", status_message=type(exc).__name__)
        raise
    finally:
        try:
            active.__exit__(None, None, None)
        except Exception:
            logger.debug("Не удалось завершить наблюдение Langfuse.")


def flush():
    if client.cache_info().currsize and (sdk := client()) is not None:
        try:
            sdk.flush()
        except Exception:
            logger.debug("Не удалось выгрузить трейсы Langfuse.")
