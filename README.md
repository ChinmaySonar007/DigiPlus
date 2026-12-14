DGP1.eyJ2IjoxLCJyIjoiMjMxMTEyIiwibiI6IkNoaW5tYXkgU29uYXIiLCJzIjoxNzk3MjI3NTQxMDQ5LCJhIjp7ImExIjoiMjcyOTc5IiwiYTIiOiI2MjcxMy4zMiIsImEzIjoiMTciLCJhNCI6IjQyLjA1IiwiYTUiOiJNSDE0MTYtMSxNSDE5MjEtMyxNSDc3NDgtMixNSDkwMDQtMSIsImE2IjoiNjI3MTYuOTEiLCJhNyI6IjE1In0sInQiOnsiYTEiOlsxODA3MzYzLDE4MDczNjNdLCJhMiI6WzE4MTcyNjksMTgxNzI2OV0sImEzIjpbMTgyNjI3MywxODI2MjczXSwiYTQiOlsxODQyMTIyLDE4NDIxMjJdLCJhNSI6WzE4NTk2OTIsMTg1OTY5Ml0sImE2IjpbNDM0NjU0NCw0MzQ2NTQ0XSwiYTciOls0MzY2MTIxLDQzNjYxMjFdfSwiY3IiOjM3MTQzMDIsImciOjY0MDc0MzJ9.14uq79a

# NOC-8061 · Mobile Network Shift Console

Streaming 5-minute mobile KPI pipeline (`kpi_5min.csv`), incident & sleeping-cell detector, and React NOC handover console built with **Node.js** (zero-dependency backend using `fs`, `readline`, `worker_threads`, and `http`) and **React + Vite**.

---

## How to Run It

### Prerequisites
- **Node.js 18+** (tested on Windows)
- Place the three generated dataset files (not committed to Git) in the repository root:
  - `kpi_5min.csv`
  - `cells.csv`
  - `maintenance.csv`

### 1. Run the Streaming Pipeline & 1 vs 4 Worker Benchmark
No `npm install` is required for the Node.js backend:
```bash
node backend/src/benchmark.js --compare
```

To apply `kpi_late.csv` incrementally using the cached baseline snapshot (`.cache/baseline-store.bin`) **without re-reading `kpi_5min.csv`**:
```bash
node backend/src/benchmark.js --late
```

### 2. Start the Backend API Server (Port 3001)
```bash
node backend/src/server.js
```
Every JSON response returned by the API includes `"handover_ref": "NOC-8061"` at the top level.

### 3. Start the React Console (Development)
In a second terminal:
```bash
npm --prefix frontend install
npm --prefix frontend run dev
```
Open `http://localhost:5173` (Vite proxies `/api/*` to `http://localhost:3001`).

### Production Build (Single Server)
```bash
npm --prefix frontend run build
node backend/src/server.js
```
Then open `http://localhost:3001`.

---

## What Was Wrong in the Data Dictionary

- **Data dictionary claim:** `prb_util` — *"ALPHA and CHARLIE send a percentage. BRAVO sends a ratio from 0 to 1."*
- **What the data actually shows:** Verified across all 272,979 clean readings in `kpi_5min.csv`:
  - **ALPHA** (102,979 readings): `rawMin = 0`, `rawMax = 99.5`, `rawMean = 42.06` → **percentage (0–100)**
  - **BRAVO** (101,976 readings): `rawMin = 0`, `rawMax = 99.5`, `rawMean = 41.971` → **percentage (0–100)**
  - **CHARLIE** (66,608 readings): `rawMin = 0`, `rawMax = 0.995`, `rawMean = 0.4216`, `rawValuesAbove1 = 0` → **ratio (0–1)**

**BRAVO and CHARLIE were swapped in the data dictionary.** Our pipeline applies `×100` to **CHARLIE** and `×1` to **ALPHA** and **BRAVO**, giving an overall mean PRB of **42.05%** with `0` out-of-range values.

---

## Pipeline Architecture & Throughput (1 vs 4 Workers)

- **Streaming & Memory:** `kpi_5min.csv` is read row-by-row using `fs.createReadStream` (`64 KB` chunks) and `readline` with bounded micro-batches (`500` lines/batch) and backpressure (`maxInFlight = workers * 2`). The full CSV is never loaded into memory.
- **Multi-Worker Deduplication (`worker_threads`):** Workers parse CSV fields, ASCII UTC timestamps, and perform local **R1** deduplication (highest `ingest_seq` wins) inside compact typed arrays before returning transferable `ArrayBuffer`s to the reducer.
- **Measured Throughput (`node backend/src/benchmark.js --compare`):**
  - **1 worker:** `1,281,695 rows/sec` (`217.3 ms`, RSS `105.7 MB`)
  - **4 workers:** `1,693,736 rows/sec` (`164.4 ms`, RSS `175.8 MB`, `1.32x` speedup)
  - *Note:* With 4 workers, parallel CSV parsing and local R1 deduplication scale throughput by `1.32×` even on a ~164 ms / 18 MB stream.

---

## Detection Logic Summary

- **R1–R3:** Dedup by highest `ingest_seq` (`272,979` baseline clean readings, `5,500` duplicates removed); max observed out-of-order lag `115 min` (within R2's 2-hour bound); running counter `dl_bytes_total` deltas in time order with `85` counter restarts (`62713.32 GB` baseline).
- **R4–R6:** Down only when `avail_sec === 0`. Baseline (`2+` consecutive down intervals): `25` incidents (`8` planned, `17` unplanned). One approved maintenance window (`CHG-72947` on `MH6008`) had no outage.
- **Change Request (`kpi_late.csv` + `MIN_INCIDENT_INTERVALS = 3`):**
  - Streamed `kpi_late.csv` (`106` rows in `39.8 ms`, `reReadFullFeed=false`) into the existing master store (`75` gaps filled, `31` readings replaced by higher `ingest_seq`), raising clean readings to `273,054` and total traffic to **`62716.91 GB` (A6)**.
  - Raising the incident threshold from `2` to `3` consecutive down intervals excluded three 10-minute (2-slot) baseline outages (`MH3750`, `MH4807`, `MH6326`) while `kpi_late.csv` revealed one new 45-minute unplanned outage (`MH2466`), resulting in **`15` unplanned incidents (A7)** (`8` planned unchanged).
- **Sleeping Cells (Day 2):** Flags cells on Day 2 (`slot >= 288`, excluding decommissioned intervals) with sustained (`>= 12` intervals / `60 min`) `avail_sec > 0` + `traffic == 0` + `rrc_conn == 0`, **only when** the same time-of-day window on Day 1 had active traffic (`day1MeanRrc >= 5` and `>= 5 MB/interval`). This cleanly separates the 4 planted sleeping cells (`MH1416-1,MH1921-3,MH7748-2,MH9004-1`) from normal nighttime-quiet cells such as `MH8315-2`.

---

## What Was Cut / Trade-Offs

- **No database or external message broker:** State is held in fixed-size typed arrays (`480 × 576` slots) in Node memory after streaming, rather than persisting to SQLite/PostgreSQL.
- **Canvas heatmap instead of geographic map:** Since `cells.csv` has no lat/lon coordinates, the console renders a `480 × 576` cell-by-time matrix on HTML5 `<canvas>` with cluster/vendor/status filters and click-to-inspect 48-hour telemetry.
- **No authentication / login screen:** Omitted per requirements for immediate shift handover access.
