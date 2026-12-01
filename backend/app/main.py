from fastapi import FastAPI

from .api.health import router as health_router
from .api.model_settings import router as model_settings_router

app = FastAPI(title="AI Engineering Workspace")
app.include_router(health_router)
app.include_router(model_settings_router)
