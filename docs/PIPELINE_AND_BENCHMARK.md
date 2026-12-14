# Streaming Pipeline & Benchmarks (`pipeline.js`, `worker.js`, `benchmark.js`)

This document explains how `kpi_5min.csv` is streamed row-by-row across multiple workers and summarizes measured throughput.

---

## 1. Row-by-Row Streaming & Backpressure

- **Stream reader:** `fs.createReadStream(csvPath, { encoding: 'utf8', highWaterMark: 64 * 1024 })` combined with `readline.createInterface` reads `kpi_5min.csv` line by line without loading the file into memory.
- **Micro-batching (`STREAM_BATCH_SIZE = 500`):** Rows are grouped into small 500-line batches (~25 KB each) before calling `worker.postMessage()`, avoiding 278,479 individual IPC calls while keeping in-flight memory tiny.
- **Backpressure (`maxInFlight = workerCount * 2`):** If all workers have 2 batches queued, the `for await (const line of rl)` loop awaits an `{ type: 'ack' }` message before reading more lines.

---

## 2. Multi-Worker Map-Reduce (`worker_threads`)

1. **Map (`worker.js`):**
   - Workers are distributed batches round-robin.
   - Each worker parses CSV columns with `indexOf` slicing, parses UTC timestamps with fast ASCII char-code arithmetic (`parseUtcIsoMsFast`), validates `ingest_seq`, and deduplicates locally into its `480 × 576` typed arrays (`highest ingest_seq wins`).
2. **Zero-Copy Transfer:**
   - On `{ type: 'flush' }`, each worker transfers its 7 typed-array `ArrayBuffer`s to the main thread via `postMessage(..., transferList)` with zero memory copying.
3. **Reduce (`pipeline.js`):**
   - Merges worker buffers into one master typed-array store using **R1** (`seq > store.masterIngestSeq[k]`), resolving cross-worker duplicates (`4,063` cross-worker + `1,437` worker-local = `5,500` total duplicates removed).
   - Computes **R3–R7**, sleeping cells, and heatmap strings in a single pass over the master store.

---

## 3. Measured Throughput (1 vs. 4 Workers)

Command:
```bash
node backend/src/benchmark.js --compare
```

Latest observed benchmark output on `kpi_5min.csv` (`278,479` rows, ~18 MB):

| Workers | Throughput | Total Time | Process RSS | Speedup |
| :---: | :---: | :---: | :---: | :---: |
| **1 worker** | `1,303,900 rows/sec` | `213.6 ms` | `105.4 MB` | `1.00×` |
| **4 workers** | `1,698,812 rows/sec` | `163.9 ms` | `173.1 MB` | **`1.30×`** |

Incremental late-feed run (`kpi_late.csv`, `106` rows): `40.2 ms` (`reReadFullFeed = false`).
