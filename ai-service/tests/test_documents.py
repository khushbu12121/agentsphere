from app import documents


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_process_txt_success(client):
    text = ("Acme refunds annual plans within 30 days. " * 40).encode()
    r = client.post("/documents/process", files={"file": ("policy.txt", text, "text/plain")}, data={"chunk_size": "300", "overlap": "40"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["chunk_count"] >= 4
    assert all(len(c["content"]) <= 300 for c in body["chunks"])
    assert body["metadata"]["extension"] == ".txt"
    assert body["chunks"][0]["position"] == 0


def test_process_pdf(client, pdf_bytes):
    r = client.post("/documents/process", files={"file": ("r.pdf", pdf_bytes, "application/pdf")})
    assert r.status_code == 200, r.text
    assert "Refunds are available" in r.json()["text"]
    assert r.json()["metadata"]["pages"] == 1


def test_process_docx(client, docx_bytes):
    r = client.post("/documents/process", files={"file": ("g.docx", docx_bytes, "application/octet-stream")})
    assert r.status_code == 200, r.text
    assert "dashboards" in r.json()["text"]


def test_rejects_unsupported_type(client):
    r = client.post("/documents/process", files={"file": ("evil.exe", b"MZ....", "application/octet-stream")})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "unsupported_type"


def test_rejects_fake_pdf(client):
    r = client.post("/documents/process", files={"file": ("fake.pdf", b"hello not a pdf", "application/pdf")})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_pdf"


def test_rejects_corrupt_pdf(client):
    r = client.post("/documents/process", files={"file": ("bad.pdf", b"%PDF-1.4 garbage garbage", "application/pdf")})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] in ("corrupt_pdf", "no_text")


def test_rejects_empty_and_binary_text(client):
    assert client.post("/documents/process", files={"file": ("e.txt", b"", "text/plain")}).status_code == 422
    r = client.post("/documents/process", files={"file": ("b.txt", b"abc\x00def", "text/plain")})
    assert r.json()["detail"]["code"] == "binary_text"


def test_bad_chunk_params(client):
    r = client.post("/documents/process", files={"file": ("a.txt", b"hello world", "text/plain")}, data={"chunk_size": "10"})
    assert r.status_code == 422


def test_chunking_is_deterministic_for_reindex():
    text = "\n\n".join(f"Paragraph {i}. " + "Sentence about refunds and plans. " * 8 for i in range(12))
    a = documents.chunk_text(text, 500, 60)
    b = documents.chunk_text(text, 500, 60)
    assert a == b
    assert all(len(c["content"]) <= 500 for c in a)
    # every paragraph label survives chunking
    joined = " ".join(c["content"] for c in a)
    assert all(f"Paragraph {i}." in joined for i in range(12))


def test_chunk_endpoint_and_embed(client):
    r = client.post("/documents/chunk", json={"text": "One. Two. Three.", "chunk_size": 100})
    assert r.status_code == 200 and r.json()["chunk_count"] == 1
    e = client.post("/documents/embed", json={"texts": ["refund policy", "refund policy rules", "kubernetes cluster"]}).json()
    v = e["vectors"]
    assert e["dims"] == 256
    assert documents.cosine(v[0], v[1]) > documents.cosine(v[0], v[2])


def test_analytics_counts(client):
    before = client.get("/analytics").json()["processing"]["documents_processed"]
    client.post("/documents/process", files={"file": ("x.txt", b"some text here for analytics", "text/plain")})
    after = client.get("/analytics").json()["processing"]
    assert after["documents_processed"] == before + 1
    assert ".txt" in after["by_type"]
