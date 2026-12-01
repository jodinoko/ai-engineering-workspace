from pydantic import BaseModel, ConfigDict, model_validator

MODELS = {
    "qwen2.5-coder:14b-instruct-q4_K_M": ("ollama", "text"),
    "qwen3-embedding:4b": ("ollama", "embedding"),
    "deepseek-flash": ("deepseek", "text"),
    "deepseek-v4-pro": ("deepseek", "text"),
}


class ModelAssignments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reviewer: str
    validator: str
    chat: str
    embedding: str

    @model_validator(mode="after")
    def check_model_kinds(self):
        for role, model in self.model_dump().items():
            kind = "embedding" if role == "embedding" else "text"
            if model not in MODELS or MODELS[model][1] != kind:
                raise ValueError(f"Модель {model} недоступна для роли {role}")
        return self
