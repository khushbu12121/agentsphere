"""AgentSphere AI service (FastAPI).

Responsibilities (bounded):
  1. Document pipeline: validate -> extract -> chunk -> metadata, embeddings interface, processing analytics.
  2. Model gateway: provider abstraction, validation, timeout/retry, fallback, streaming, usage, health.
It is stateless and owns no business data; PostgreSQL access stays in the Express API.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import documents, gateway

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","msg":"%(message)s"}')
log = logging.getLogger("ai-service")

app = FastAPI(title="AgentSphere AI Service", version="1.0.0", description="Document processing + model gateway")
EMBEDDER = documents.HashingEmbedder()
STARTED = time.time()


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    t0 = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    if request.url.path != "/health":
        log.info(f"{request.method} {request.url.path} {response.status_code} {int((time.perf_counter() - t0) * 1000)}ms rid={rid}")
    return response


@app.exception_handler(Exception)
async def unhandled(_request: Request, exc: Exception):
    log.error(f"unhandled error: {type(exc).__name__}")
    return JSONResponse(status_code=500, content={"detail": {"code": "internal", "message": "Internal processing error"}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "agentsphere-ai", "uptime_s": int(time.time() - STARTED)}


# ---------------- Documents ----------------
@app.post("/documents/process")
async def process_document(file: UploadFile = File(...), chunk_size: int = Form(800), overlap: int = Form(100)):
    if not (100 <= chunk_size <= 8000) or not (0 <= overlap <= 2000):
        raise HTTPException(422, {"code": "bad_params", "message": "chunk_size must be 100-8000 and overlap 0-2000"})
    data = await file.read(documents.MAX_BYTES + 1)
    try:
        return await asyncio.to_thread(documents.process, file.filename or "upload", data, chunk_size, overlap)
    except documents.DocumentError as e:
        raise HTTPException(422, {"code": e.code, "message": e.message})


@app.post("/documents/extract")
async def extract(file: UploadFile = File(...)):
    data = await file.read(documents.MAX_BYTES + 1)
    try:
        text, meta = await asyncio.to_thread(documents.extract_text, file.filename or "upload", data)
    except documents.DocumentError as e:
        raise HTTPException(422, {"code": e.code, "message": e.message})
    return {"text": text, "metadata": meta}


class ChunkRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2_000_000)
    chunk_size: int = Field(default=800, ge=100, le=8000)
    overlap: int = Field(default=100, ge=0, le=2000)


@app.post("/documents/chunk")
def chunk(req: ChunkRequest):
    chunks = documents.chunk_text(documents.normalize(req.text), req.chunk_size, req.overlap)
    return {"chunk_count": len(chunks), "chunks": chunks}


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=256)


@app.post("/documents/embed")
def embed(req: EmbedRequest):
    """Embedding interface (hashing embedder stand-in; swap for a real model + vector store)."""
    return {"model": EMBEDDER.name, "dims": EMBEDDER.dims, "vectors": EMBEDDER.embed(req.texts)}


@app.get("/analytics")
def analytics():
    return {"processing": documents.STATS.snapshot(), "providers": gateway.health()}


# ---------------- Model gateway ----------------
@app.post("/v1/generate", response_model=gateway.GenerateResponse)
async def generate(req: gateway.GenerateRequest):
    try:
        return await gateway.generate(req)
    except gateway.ProviderError as e:
        raise HTTPException(502, {"code": "provider_error", "message": str(e)})


@app.post("/v1/generate/stream")
async def generate_stream(req: gateway.GenerateRequest):
    """SSE streaming: token-ish chunks, then a final usage event."""
    try:
        result = await gateway.generate(req)
    except gateway.ProviderError as e:
        raise HTTPException(502, {"code": "provider_error", "message": str(e)})

    async def events():
        words = result.text.split(" ")
        for i in range(0, len(words), 4):
            yield f"event: token\ndata: {json.dumps({'text': ' '.join(words[i:i + 4]) + ' '})}\n\n"
            await asyncio.sleep(0.02)
        yield f"event: done\ndata: {result.model_dump_json(exclude={'text'})}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")


@app.get("/v1/providers")
def providers():
    return {"providers": [{"name": k, "default_model": gateway.DEFAULT_MODEL[k], "pricing_per_1k": gateway.PRICING[gateway.DEFAULT_MODEL[k]]} for k in gateway.PROVIDERS]}


@app.get("/v1/providers/health")
def providers_health():
    return {"status": "ok", "providers": gateway.health()}
