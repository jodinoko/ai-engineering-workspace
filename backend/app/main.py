from contextlib import asynccontextmanager

from fastapi import FastAPI

from .api.chat import router as chat_router
from .api.conversations import router as conversations_router
from .api.health import router as health_router
from .api.indexing import router as indexing_router
from .api.knowledge import router as knowledge_router
from .api.model_settings import router as model_settings_router
from .api.projects import router as projects_router
from .api.search import router as search_router
from .indexing.worker import start_worker


@asynccontextmanager
async def lifespan(app):
    stop, thread = start_worker()
    try:
        yield
    finally:
        stop.set()
        thread.join(timeout=1)


app = FastAPI(title="AI Engineering Workspace", lifespan=lifespan)
app.include_router(chat_router)
app.include_router(conversations_router)
app.include_router(health_router)
app.include_router(indexing_router)
app.include_router(knowledge_router)
app.include_router(model_settings_router)
app.include_router(projects_router)
app.include_router(search_router)
