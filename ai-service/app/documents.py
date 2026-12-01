"""Document pipeline: validation -> text extraction -> chunking -> metadata (+ embedding interface).

This service is stateless: it never touches the database. The Express API owns
documents/chunks in PostgreSQL and calls this service to do the CPU-bound processing.
"""
from __future__ import annotations

import hashlib
import io
import math
import re
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field

MAX_BYTES = 5 * 1024 * 1024
SUPPORTED = {
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


class DocumentError(ValueError):
    """Expected, user-facing processing error (bad file, no text, ...)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def extension(filename: str) -> str:
    m = re.search(r"(\.[A-Za-z0-9]+)$", filename or "")
    return m.group(1).lower() if m else ""


def validate(filename: str, data: bytes) -> str:
    ext = extension(filename)
    if ext not in SUPPORTED:
        raise DocumentError("unsupported_type", f"Unsupported file type '{ext or 'none'}'. Allowed: {', '.join(SUPPORTED)}")
    if not data:
        raise DocumentError("empty_file", "File is empty")
    if len(data) > MAX_BYTES:
        raise DocumentError("too_large", f"File exceeds {MAX_BYTES // (1024 * 1024)} MB")
    if ext == ".pdf" and not data.startswith(b"%PDF-"):
        raise DocumentError("invalid_pdf", "File content is not a valid PDF")
    if ext == ".docx" and not data.startswith(b"PK"):
        raise DocumentError("invalid_docx", "File content is not a valid DOCX")
    if ext in (".txt", ".md") and b"\x00" in data:
        raise DocumentError("binary_text", "Text file contains binary data")
    return ext


def extract_text(filename: str, data: bytes) -> tuple[str, dict]:
    ext = validate(filename, data)
    meta: dict = {"extension": ext, "mime_type": SUPPORTED[ext], "size_bytes": len(data)}
    if ext in (".txt", ".md"):
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            text = data.decode("latin-1")
            meta["encoding"] = "latin-1"
    elif ext == ".pdf":
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise DocumentError("encrypted_pdf", "Encrypted PDFs are not supported")
            pages = [(p.extract_text() or "") for p in reader.pages]
        except DocumentError:
            raise
        except Exception as e:  # malformed PDF
            raise DocumentError("corrupt_pdf", f"Could not read PDF: {type(e).__name__}") from e
        meta["pages"] = len(pages)
        text = "\n\n".join(pages)
    else:
        from docx import Document

        try:
            doc = Document(io.BytesIO(data))
        except Exception as e:
            raise DocumentError("corrupt_docx", f"Could not read DOCX: {type(e).__name__}") from e
        paras = [p.text for p in doc.paragraphs]
        for table in doc.tables:
            for row in table.rows:
                paras.append(" | ".join(c.text for c in row.cells))
        meta["paragraphs"] = len(paras)
        text = "\n\n".join(paras)
    text = normalize(text)
    if len(text.strip()) < 2:
        raise DocumentError("no_text", "No extractable text found (scanned PDFs need OCR, which is not supported)")
    meta["sha256"] = hashlib.sha256(data).hexdigest()
    meta["char_count"] = len(text)
    meta["word_count"] = len(text.split())
    return text, meta


def normalize(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def estimate_tokens(text: str) -> int:
    return max(1, math.ceil(len(text) / 4))


_SENT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])")


def split_units(text: str) -> list[str]:
    """Paragraphs, further split into sentences when a paragraph is long."""
    units: list[str] = []
    for para in re.split(r"\n\s*\n", text):
        para = para.strip()
        if not para:
            continue
        if len(para) <= 400:
            units.append(para)
        else:
            units.extend(s.strip() for s in _SENT.split(para) if s.strip())
    return units


def chunk_text(text: str, chunk_size: int = 800, overlap: int = 100) -> list[dict]:
    """Greedy packing of paragraph/sentence units up to chunk_size chars with tail overlap.
    Deterministic: same input + params -> same chunks (makes re-indexing repeatable)."""
    if chunk_size < 100:
        raise DocumentError("bad_params", "chunk_size must be >= 100")
    overlap = max(0, min(overlap, chunk_size // 2))
    chunks: list[str] = []
    current = ""
    for unit in split_units(text):
        while len(unit) > chunk_size:  # hard-split very long units
            head, unit = unit[:chunk_size], unit[chunk_size - overlap:]
            if current:
                chunks.append(current)
                current = ""
            chunks.append(head)
        candidate = f"{current}\n\n{unit}" if current else unit
        if len(candidate) <= chunk_size:
            current = candidate
        else:
            chunks.append(current)
            tail = current[-overlap:] if overlap else ""
            tail = tail[tail.find(" ") + 1:] if " " in tail else tail
            current = f"{tail} {unit}".strip() if tail else unit
    if current:
        chunks.append(current)
    return [{"position": i, "content": c, "token_count": estimate_tokens(c)} for i, c in enumerate(chunks)]


# ---------------- Embedding interface ----------------
class Embedder(ABC):
    name: str
    dims: int

    @abstractmethod
    def embed(self, texts: list[str]) -> list[list[float]]: ...


class HashingEmbedder(Embedder):
    """Deterministic, dependency-free embedding (feature hashing of word unigrams/bigrams).
    A stand-in for a real embedding model; swap in another Embedder to use a vector DB."""

    name = "hashing-v1"

    def __init__(self, dims: int = 256):
        self.dims = dims

    def embed(self, texts: list[str]) -> list[list[float]]:
        out = []
        for t in texts:
            vec = [0.0] * self.dims
            words = re.findall(r"[a-z0-9]+", t.lower())
            feats = words + [f"{a}_{b}" for a, b in zip(words, words[1:])]
            for f in feats:
                h = int(hashlib.md5(f.encode()).hexdigest(), 16)
                vec[h % self.dims] += 1.0 if (h >> 8) & 1 else -1.0
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            out.append([round(v / norm, 6) for v in vec])
        return out


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


# ---------------- Processing analytics (in-memory) ----------------
@dataclass
class Stats:
    documents_processed: int = 0
    documents_failed: int = 0
    chunks_created: int = 0
    bytes_processed: int = 0
    total_ms: float = 0.0
    by_type: dict = field(default_factory=dict)
    errors: dict = field(default_factory=dict)

    def snapshot(self) -> dict:
        n = self.documents_processed
        return {
            "documents_processed": n,
            "documents_failed": self.documents_failed,
            "chunks_created": self.chunks_created,
            "bytes_processed": self.bytes_processed,
            "avg_processing_ms": round(self.total_ms / n, 2) if n else 0,
            "avg_chunks_per_document": round(self.chunks_created / n, 2) if n else 0,
            "by_type": self.by_type,
            "errors_by_code": self.errors,
        }


STATS = Stats()


def process(filename: str, data: bytes, chunk_size: int = 800, overlap: int = 100) -> dict:
    t0 = time.perf_counter()
    try:
        text, meta = extract_text(filename, data)
        chunks = chunk_text(text, chunk_size, overlap)
    except DocumentError as e:
        STATS.documents_failed += 1
        STATS.errors[e.code] = STATS.errors.get(e.code, 0) + 1
        raise
    ms = (time.perf_counter() - t0) * 1000
    STATS.documents_processed += 1
    STATS.chunks_created += len(chunks)
    STATS.bytes_processed += len(data)
    STATS.total_ms += ms
    STATS.by_type[meta["extension"]] = STATS.by_type.get(meta["extension"], 0) + 1
    return {
        "filename": filename,
        "metadata": meta,
        "text": text,
        "chunks": chunks,
        "chunk_count": len(chunks),
        "params": {"chunk_size": chunk_size, "overlap": overlap},
        "processing_ms": round(ms, 2),
    }
