# System Design — NOC-8061 Mobile Network Shift Console

This document describes the architecture, module responsibilities, in-memory binary storage, and frontend HUD design.

---

## 1. High-Level Architecture

The application separates a **zero-dependency Node.js streaming engine + HTTP API** (`backend/`) from a **React + Vite Command HUD** (`frontend/`):

```mermaid
flowchart LR
    subgraph Inputs["Local CSV Files (gitignored)"]
        KPI["kpi_5min.csv (278,479 rows)"]
        LATE["kpi_late.csv (106 rows)"]
        CELLS["cells.csv (480 cells)"]
        MAINT["maintenance.csv (9 windows)"]
    end

    subgraph Backend["Node.js Backend (backend/src/)"]
        LOAD["loaders.js<br/>Metadata + IST→UTC"]
        STREAM["pipeline.js<br/>createReadStream (64 KB) + readline"]
        WORKERS["worker.js × N (1 or 4)<br/>worker_threads local R1 dedup"]
        SNAP[".cache/baseline-store.bin<br/>Binary typed-array snapshot"]
        RECOMP["pipeline.js (recomputeFromStore)<br/>R3 Traffic · R4–R6 Incidents · R7 PRB"]
        SLEEP["sleeping.js<br/>Day-2 vs Day-1 Baseline"]
        API["server.js (:3001)<br/>JSON API + handover_ref: NOC-8061"]
    end

    subgraph Frontend["React + Vite Console (frontend/src/)"]
        APP["App.jsx"]
        SUM["SummaryCards.jsx (KPI Rings)"]
        HM["HeatmapView.jsx (480×576 Canvas)"]
        SIDE["HudSidebar.jsx (Alerts + Pipeline)"]
        INC["IncidentsView.jsx"]
        SLP["SleepingView.jsx"]
        MOD["CellDetailModal.jsx (48h SVGs)"]
    end

    CELLS & MAINT --> LOAD --> STREAM
    KPI --> STREAM -->|"500-line batches"| WORKERS
    WORKERS -->|"Transferable ArrayBuffers"| RECOMP
    STREAM <--> SNAP
    LATE -->|"Incremental R1 merge"| RECOMP
    RECOMP --> SLEEP
    RECOMP & SLEEP --> API
    API -->|"JSON"| APP
    APP --> SUM & HM & SIDE & INC & SLP & MOD
```

---

## 2. Module Map

### Backend (`backend/src/`)
| File | Responsibility |
| :--- | :--- |
| `config.js` | Feed window (`FEED_START_MS`, `TOTAL_INTERVALS = 576`, `DAY2_START_SLOT = 288`), `HANDOVER_REF = 'NOC-8061'`, `MIN_INCIDENT_INTERVALS = 3`, `GB_DIVISOR = 1_000_000_000`, `VENDOR_PRB_MULTIPLIER`, and file paths. |
| `loaders.js` | Loads `cells.csv` (480 cells, `decommissioned_at_ms`) and `maintenance.csv` (converting `start_ist`/`end_ist` from UTC+05:30 to UTC epoch ms). |
| `worker.js` | `worker_threads` worker. Splits CSV rows with `indexOf`, parses ISO timestamps via ASCII arithmetic, validates `ingest_seq`, and deduplicates locally into compact typed arrays. |
| `pipeline.js` | Streams CSVs row-by-row with backpressure, merges worker `ArrayBuffer`s via **R1**, persists/loads `.cache/baseline-store.bin`, computes **R3–R7**, merges site incidents, calls `sleeping.js`, and builds `480 × 576` heatmap strings. |
| `sleeping.js` | Identifies Day-2 sleeping cells by comparing sustained available-idle runs against Day-1 same-hour baselines and builds 24h comparison profiles. |
| `benchmark.js` | CLI entrypoint for `--compare` (1w vs. 4w), `--late` (snapshot + `kpi_late.csv`), and `--workers <N>`. |
| `server.js` | `node:http` server on port `3001` with CORS, `sendJson()` wrapper (`handover_ref: "NOC-8061"`), `/api/*` endpoints, and static serving from `frontend/dist`. |

### Frontend (`frontend/src/`)
| File | Responsibility |
| :--- | :--- |
| `api.js` | Fetch helpers for `/api/summary`, `/api/incidents`, `/api/heatmap`, `/api/sleeping`, `/api/cell/:cellId`, `/api/benchmark`. |
| `App.jsx` | Top HUD bar, tab routing (`Cell-Time Map`, `Incidents`, `Sleeping Cells`), and drill-down modal state. |
| `components/SummaryCards.jsx` | 5-card KPI strip with circular SVG ring gauges for **A1–A7** and change-request status ribbon. |
| `components/HeatmapView.jsx` | Interactive `480 × 576` `<canvas>` matrix with run-length batched rendering, pinned `Cell ID` rail, `Zoom: Overview / Detailed`, and `Show Anomalies Only` toggle. |
| `components/HudSidebar.jsx` | Live **Alert Feed** (sleeping suspects + unplanned incidents) and **Live Worker Pipeline** (vendor PRB audit bars + 1w/4w benchmark trigger). |
| `components/IncidentsView.jsx` | Filterable incident table (`All`, `Unplanned`, `Planned`) and toggleable `maintenance.csv` IST→UTC window audit. |
| `components/SleepingView.jsx` | Sleeping-cell evidence cards (Day 1 vs. Day 2 metrics + 24h SVG bar comparison) and normal quiet-night control table. |
| `components/CellDetailModal.jsx` | Lazy-loaded 48h SVG line charts (Traffic MB, RRC Users, PRB %, Availability `avail_sec`) and related incidents for any clicked cell. |

---

## 3. Binary Store Layout (`480 × 576 = 276,480` Slots)

To avoid garbage collection and object allocation overhead for ~278k rows, each cell-interval `(cellIdx, slot)` maps to integer index `k = cellIdx * 576 + slot` across seven contiguous typed arrays (~10.5 MB total per worker):

| Array | Type | Bytes | Meaning |
| :--- | :--- | :---: | :--- |
| `masterIngestSeq` | `Float64Array` | 2.21 MB | Highest `ingest_seq` seen (`-1` = missing) |
| `masterDlBytes` | `Float64Array` | 2.21 MB | Cumulative downlink bytes (`NaN` = empty) |
| `masterPrbRaw` | `Float64Array` | 2.21 MB | Raw vendor PRB (`NaN` = empty) |
| `masterRrcConn` | `Int32Array` | 1.11 MB | Average connected RRC users |
| `masterDropCalls` | `Int32Array` | 1.11 MB | Dropped calls |
| `masterCallAttempts` | `Int32Array` | 1.11 MB | Attempted calls |
| `masterAvailSec` | `Int16Array` | 0.55 MB | Seconds available (`0–300`, `-1` = empty) |

---

## 4. UI Design (`STYLE 04 — Command HUD / Cyber Telemetry`)

- Dark obsidian radial theme (`#060b14` backdrop, `#0b1322` glass panels, cyan hairline borders).
- **Canvas Matrix Optimization:** Adjacent horizontal slots with the same state code (`'0'`–`'5'`) are merged into single `fillRect` spans per row, keeping hover/filter updates instantaneous across all `276,480` intervals.
