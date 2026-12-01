"""Small correctness + performance benchmark for the document pipeline.
Run: python -m benchmarks.bench_pipeline"""
import statistics
import time

from app import documents

PARA = "Acme refunds annual plans within 30 days. Monthly plans are not refunded for partial months. "
SIZES = {"10KB": 10_000, "100KB": 100_000, "1MB": 1_000_000}


def main():
    print(f"{'size':>6} {'chunks':>7} {'median ms':>10} {'MB/s':>8}  lossless")
    for label, n in SIZES.items():
        text = "\n\n".join(PARA * 4 for _ in range(max(1, n // (len(PARA) * 4))))[:n]
        data = text.encode()
        runs = []
        for _ in range(5):
            t0 = time.perf_counter()
            out = documents.process("bench.txt", data, 800, 100)
            runs.append((time.perf_counter() - t0) * 1000)
        med = statistics.median(runs)
        # correctness: every sentence of the source appears in some chunk
        src_sents = set(s.strip() for s in documents.normalize(text).split(". ") if len(s.strip()) > 10)
        joined = " ".join(c["content"] for c in out["chunks"])
        lossless = all(s in joined for s in list(src_sents)[:200])
        print(f"{label:>6} {out['chunk_count']:>7} {med:>10.1f} {len(data) / 1e6 / (med / 1000):>8.1f}  {lossless}")


if __name__ == "__main__":
    main()
