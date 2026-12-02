from collections.abc import Iterator
from io import BytesIO
from pathlib import PurePosixPath

from pypdf import PdfReader
from pypdf.errors import PyPdfError

CHUNK_SIZE = 1200
CHUNK_OVERLAP = 160


def _pages(path: str, raw: bytes) -> Iterator[tuple[int | None, str]]:
    suffix = PurePosixPath(path).suffix.lower()
    if suffix in (".md", ".markdown", ".txt"):
        try:
            yield None, raw.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("Документ должен быть в кодировке UTF-8.") from exc
    elif suffix == ".pdf":
        try:
            reader = PdfReader(BytesIO(raw))
            for number, page in enumerate(reader.pages, start=1):
                yield number, page.extract_text()
        except PyPdfError as exc:
            raise ValueError("Не удалось извлечь текст из PDF.") from exc
    else:
        raise ValueError("Поддерживаются только файлы Markdown, TXT и PDF.")


def document_chunks(path: str, raw: bytes) -> Iterator[tuple[int | None, str]]:
    for page, text in _pages(path, raw):
        start = 0
        while start < len(text):
            end = min(start + CHUNK_SIZE, len(text))
            if end < len(text):
                # Prefer a nearby line or word boundary, including in long paragraphs.
                for separator in ("\n", " "):
                    boundary = text.rfind(separator, start + CHUNK_SIZE // 2, end)
                    if boundary != -1:
                        end = boundary + 1
                        break
            chunk = text[start:end].strip()
            if chunk:
                yield page, chunk
            if end == len(text):
                break
            start = end - CHUNK_OVERLAP
