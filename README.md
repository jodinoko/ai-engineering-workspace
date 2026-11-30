# AI Engineering Workspace

Дипломный проект по поиску в коде и документации, а также автоматизации код-ревью.

## Локальный запуск

Запустите Docker Desktop и Ollama на Mac. При первом запуске выполните из корня репозитория

```sh
ollama pull qwen2.5-coder:14b-instruct-q4_K_M
python3 scripts/init_env.py
```

```sh
docker compose up -d --build --wait
docker compose exec backend python -m backend.app.smoke
```

Вторая команда отправляет вопрос в Ollama и выводит ответ, задержку и ссылку на сохранённый трейс. Для входа в Langfuse используйте `LANGFUSE_USER_EMAIL` и `LANGFUSE_USER_PASSWORD` из `.env`.

[Интерфейс](http://localhost:3000) · [Langfuse](http://localhost:3001) · [Проверка backend](http://localhost:8000/health)

## Модели

- **`qwen2.5-coder:14b-instruct-q4_K_M`** — для локального ревью. Модель обучена анализировать код, а её квантованные веса занимают около 9 ГБ и помещаются в память M1 Pro с 32 ГБ.
- **`qwen3-embedding:4b`** — для поиска по документации и коду. Поддерживает запросы на русском и поиск исходного кода по текстовому описанию. Веса занимают 2,5 ГБ.
- **`deepseek-flash`** — для проверки замечаний Qwen по diff. Вызов через API позволяет использовать вторую модель для ревью без дополнительной нагрузки на память Mac.
