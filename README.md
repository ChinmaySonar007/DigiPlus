DGP1.eyJ2IjoxLCJyIjoiMjMxMTEyIiwibiI6IkNoaW5tYXkgU29uYXIiLCJzIjoxNzk3MjI3NTQxMDQ5LCJhIjp7ImExIjoiMjcyOTc5IiwiYTIiOiI2MjcxMy4zMiIsImEzIjoiMTciLCJhNCI6IjQyLjA1IiwiYTUiOiJNSDE0MTYtMSxNSDE5MjEtMyxNSDc3NDgtMixNSDkwMDQtMSIsImE2IjoiNjI3MTYuOTEiLCJhNyI6IjE1In0sInQiOnsiYTEiOlsxODA3MzYzLDE4MDczNjNdLCJhMiI6WzE4MTcyNjksMTgxNzI2OV0sImEzIjpbMTgyNjI3MywxODI2MjczXSwiYTQiOlsxODQyMTIyLDE4NDIxMjJdLCJhNSI6WzE4NTk2OTIsMTg1OTY5Ml0sImE2IjpbNDM0NjU0NCw0MzQ2NTQ0XSwiYTciOls0MzY2MTIxLDQzNjYxMjFdfSwiY3IiOjM3MTQzMDIsImciOjY0MDc0MzJ9.14uq79a

# TowerWatch · NOC-8061 Mobile Network Shift Console

Streaming 5-minute mobile network KPI pipeline, incident & sleeping-cell detector, and React Command HUD console built with **Node.js** (zero external backend dependencies) and **React + Vite**.

---

## Documentation Index

| Document | Focus |
| :--- | :--- |
| [SYSTEM_DESIGN.md](./docs/SYSTEM_DESIGN.md) | End-to-end architecture, module map, typed-array memory layout, and UI design |
| [BUSINESS_RULES.md](./docs/BUSINESS_RULES.md) | Exact rules **R1–R7**, data dictionary discrepancy, and maintenance timezone logic |
| [RESULTS_AND_ANSWERS.md](./docs/RESULTS_AND_ANSWERS.md) | Verified answers **A1–A7**, vendor PRB audit, and incident summaries |
| [SLEEPING_CELLS.md](./docs/SLEEPING_CELLS.md) | Day-2 sleeping-cell detection method, Day-1 baseline comparison, and evidence |
| [PIPELINE_AND_BENCHMARK.md](./docs/PIPELINE_AND_BENCHMARK.md) | Row-by-row streaming, `worker_threads` backpressure, and 1w vs. 4w throughput |
| [CHANGE_REQUEST.md](./docs/CHANGE_REQUEST.md) | Incremental `kpi_late.csv` ingestion (no full re-read) and 3-interval incident rule |
| [TESTING_AND_QA.md](./docs/TESTING_AND_QA.md) | Automated `node:test` suite (`backend/test/`), coverage, and verification checks |
| [SECURITY_AND_CI.md](./docs/SECURITY_AND_CI.md) | `.gitignore` data hygiene, input/path guards, and deployment/CI notes |
| [API_REFERENCE.md](./docs/API_REFERENCE.md) | All `/api/*` endpoints and the mandatory `"handover_ref": "NOC-8061"` contract |
| [LIMITATIONS_AND_DECISIONS.md](./docs/LIMITATIONS_AND_DECISIONS.md) | What was cut, architectural trade-offs, and live-change guide |

---

## How to Run It

### Prerequisites
- **Node.js 18+** (tested on Node v24.13.0 on Windows)
- Place the generated CSVs (not committed to Git) in the repository root: `kpi_5min.csv`, `cells.csv`, `maintenance.csv`, and (for the change request) `kpi_late.csv`.

### 1. Run Pipeline & 1 vs. 4 Worker Benchmark
No `npm install` is required for the backend:
```bash
node backend/src/benchmark.js --compare
```
To run only the incremental change request using the cached baseline snapshot (`.cache/baseline-store.bin`) without re-reading `kpi_5min.csv`:
```bash
node backend/src/benchmark.js --late
```

### 2. Run Backend Tests
```bash
npm test
```

### 3. Start Backend API & React Console
Terminal 1 (API server on `http://localhost:3001`):
```bash
node backend/src/server.js
```
Terminal 2 (React dev console on `http://localhost:5173`):
```bash
npm --prefix frontend install
npm --prefix frontend run dev
```
Or build for single-server production on `http://localhost:3001`:
```bash
npm --prefix frontend run build
node backend/src/server.js
```

---

## What Was Wrong in the Data Dictionary

- **Dictionary claim:** `prb_util` — *"ALPHA and CHARLIE send a percentage. BRAVO sends a ratio from 0 to 1."*
- **What the data actually shows:** Audited across all `272,979` clean baseline readings:
  - **ALPHA** (`102,979` readings): `rawMin = 0`, `rawMax = 99.5`, `rawMean = 42.06` → **percentage (0–100)**
  - **BRAVO** (`101,976` readings): `rawMin = 0`, `rawMax = 99.5`, `rawMean = 41.971` → **percentage (0–100)**
  - **CHARLIE** (`66,608` readings): `rawMin = 0`, `rawMax = 0.995`, `rawMean = 0.4216`, `0` values `> 1` → **ratio (0–1)**

**BRAVO and CHARLIE were swapped in the data dictionary.** The pipeline applies `×100` to `CHARLIE` and `×1` to `ALPHA` and `BRAVO`.

---

## Measured Throughput (1 vs. 4 Workers)

Measured via `node backend/src/benchmark.js --compare` on `kpi_5min.csv` (`278,479` rows):
- **1 worker:** `1,303,900 rows/sec` (`213.6 ms`, RSS `105.4 MB`)
- **4 workers:** `1,698,812 rows/sec` (`163.9 ms`, RSS `173.1 MB`, **`1.30x` speedup**)

---

## What Was Cut

- **No external database or message broker:** Deduplicated slots (`480 × 576 = 276,480`) are stored in fixed-size typed arrays in memory with a binary snapshot cache (`.cache/baseline-store.bin`) instead of SQLite/PostgreSQL/Kafka.
- **HTML5 Canvas heatmap instead of geographic map:** `cells.csv` provides no lat/lon coordinates, so the console renders a `480 × 576` cell-by-time matrix on `<canvas>` with cluster/vendor/anomaly filters and 48h drill-down charts.
- **No login screen / authentication:** Omitted per specification for immediate shift-handover access.
