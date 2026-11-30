export const modelCatalog = [
  { id: "qwen2.5-coder:14b-instruct-q4_K_M", provider: "Ollama", kind: "text" },
  { id: "qwen3-embedding:4b", provider: "Ollama", kind: "embedding" },
  { id: "deepseek-flash", provider: "DeepSeek API", kind: "text" },
  { id: "deepseek-v4-pro", provider: "DeepSeek API", kind: "text" },
];

export const modelLabels = {
  reviewer: "Ревью кода",
  validator: "Проверка замечаний",
  chat: "Чат по документам",
  embedding: "Эмбеддинги для поиска",
};

export const defaultModels = {
  reviewer: modelCatalog[0].id,
  validator: "deepseek-flash",
  chat: modelCatalog[0].id,
  embedding: "qwen3-embedding:4b",
};
