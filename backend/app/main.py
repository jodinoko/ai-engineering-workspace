from fastapi import FastAPI

from .api.health import router as health_router
from .api.knowledge import router as knowledge_router
from .api.model_settings import router as model_settings_router
from .api.projects import router as projects_router

app = FastAPI(title="AI Engineering Workspace")
app.include_router(health_router)
app.include_router(knowledge_router)
app.include_router(model_settings_router)
app.include_router(projects_router)
