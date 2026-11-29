from fastapi import FastAPI

app = FastAPI(title="AI Engineering Workspace")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
