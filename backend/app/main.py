from contextlib import asynccontextmanager

from fastapi import FastAPI

from .api.chat import router as chat_router
from .api.conversations import router as conversations_router
from .api.health import router as health_router
from .api.indexing import router as indexing_router
from .api.knowledge import router as knowledge_router
from .api.model_settings import router as model_settings_router
from .api.project_code import router as project_code_router
from .api.project_reviews import router as project_reviews_router
from .api.project_reviews import settings_router as review_settings_router
from .api.projects import router as projects_router
from .api.search import router as search_router
from .code_index.worker import start_worker as start_code_worker
from .indexing.worker import start_worker as start_index_worker
from .reviews.worker import start_worker as start_review_worker
from .telemetry import flush


@asynccontextmanager
async def lifespan(app):
    workers = [start_index_worker(), start_review_worker(), start_code_worker()]
    try:
        yield
    finally:
        for stop, _ in workers:
            stop.set()
        for _, thread in workers:
            thread.join(timeout=1)
        flush()


app = FastAPI(title="AI Engineering Workspace", lifespan=lifespan)
app.include_router(chat_router)
app.include_router(conversations_router)
app.include_router(health_router)
app.include_router(indexing_router)
app.include_router(knowledge_router)
app.include_router(model_settings_router)
app.include_router(projects_router)
app.include_router(project_code_router)
app.include_router(project_reviews_router)
app.include_router(review_settings_router)
app.include_router(search_router)
