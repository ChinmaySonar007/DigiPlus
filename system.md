# System Architecture & Design — NOC-8061 Mobile Network Shift Console

This document explains the complete architecture, data flow, algorithms, API contract, and performance characteristics of the **NOC-8061** streaming pipeline and web console.

---

## 1. High-Level Architecture

The system has two decoupled layers:
1. **Zero-Dependency Node.js Backend (`backend/`)**: Streams `kpi_5min.csv` row-by-row through a `worker_threads` pool, merges deduplicated slots into compact typed arrays, computes rules **R1–R7** and Day-2 sleeping-cell detection, and serves a JSON HTTP API (plus static `frontend/dist` in production).
2. **React + Vite Console (`frontend/`)**: No-login shift handover dashboard displaying KPI answers (`A1–A5`), an interactive `480 × 576` cell-over-time HTML5 `<canvas>` heatmap, a filterable incident log with maintenance-window matching, sleeping-cell evidence cards, and a click-through 48-hour cell telemetry modal.

```mermaid
flowchart LR
    subgraph Inputs["Local CSV Inputs (gitignored)"]
        KPI["kpi_5min.csv<br/>278,479 rows (~18 MB)"]
        CELLS["cells.csv<br/>480 cells, 160 sites"]
        MAINT["maintenance.csv<br/>9 windows (IST)"]
    end

    subgraph Backend["Node.js Backend (zero external deps)"]
        LOAD["loaders.js<br/>Cells + IST→UTC Windows"]
        STREAM["pipeline.js<br/>fs.createReadStream (64 KB)<br/>+ readline + backpressure"]
        W1["worker.js #1"]
        W2["worker.js #2"]
        W3["worker.js #3"]
        W4["worker.js #4"]
        REDUCE["pipeline.js (Reducer)<br/>Cross-worker R1 merge<br/>R3 Traffic · R4–R6 Incidents · R7 PRB"]
        SLEEP["sleeping.js<br/>Day 2 vs Day 1 Baseline"]
        API["server.js (:3001)<br/>sendJson() injects handover_ref"]
    end

    subgraph Frontend["React + Vite Console (:5173)"]
        UI["App.jsx"]
        SUM["SummaryCards.jsx<br/>A1–A5 + Vendor Audit + Bench"]
        HM["HeatmapView.jsx<br/>480×576 Canvas"]
        INC["IncidentsView.jsx<br/>Unplanned / Planned + Windows"]
        SLP["SleepingView.jsx<br/>Day 1 vs Day 2 Evidence"]
        MOD["CellDetailModal.jsx<br/>48h SVG Telemetry"]
    end

    CELLS --> LOAD
    MAINT --> LOAD
    LOAD --> STREAM
    KPI --> STREAM
    STREAM -->|"500-line batches"| W1 & W2 & W3 & W4
    W1 & W2 & W3 & W4 -->|"Transferable ArrayBuffers"| REDUCE
    REDUCE --> SLEEP
    REDUCE --> API
    SLEEP --> API
    API -->|"JSON + handover_ref: NOC-8061"| UI
    UI --> SUM & HM & INC & SLP & MOD
```

---

## 2. Module Map

### Backend (`backend/src/`)
| File | Responsibility |
| :--- | :--- |
| `config.js` | Feed bounds (`2026-12-07T00:00:00Z`, `576` intervals, `DAY2_START_SLOT = 288`), `HANDOVER_REF = 'NOC-8061'`, `GB_DIVISOR = 1_000_000_000`, `VENDOR_PRB_MULTIPLIER`, batch size (`500`), default worker count (`4`), and port (`3001`). |
| `loaders.js` | Reads `cells.csv` (480 cells, `site_id`, `vendor`, `status`, `decommissioned_at`) and `maintenance.csv` (converting `start_ist` / `end_ist` from UTC+05:30 to UTC epoch ms). |
| `worker.js` | `worker_threads` worker. Parses CSV lines using `indexOf` slicing and fast ASCII UTC timestamp parsing, tracks max out-of-order lag (R2), and performs local **R1** deduplication (highest `ingest_seq` wins) inside typed arrays. |
| `pipeline.js` | Orchestrates row-by-row streaming with backpressure, spawns/flushes/terminates workers, merges transferable typed-array buffers, computes **R3–R7**, builds site-merged incidents, invokes `sleeping.js`, and encodes the `480 × 576` heatmap strings. |
| `sleeping.js` | Detects Day-2 sleeping cells by comparing sustained available-but-idle streaks (`avail_sec > 0`, `traffic === 0`, `rrc_conn === 0`) against the exact same time-of-day window on Day 1 (`slot - 288`). |
| `benchmark.js` | CLI entrypoint supporting `--compare` (1 worker vs. 4 workers) and `--workers <N>`. Prints throughput, **A1–A5**, diagnostics, vendor PRB audit, incidents, and top sleeping-cell candidates. |
| `server.js` | Zero-dependency `node:http` server serving `/api/*` endpoints with CORS and optional static serving from `frontend/dist`. Injects top-level `"handover_ref": "NOC-8061"` on every JSON response via `sendJson()`. |

### Frontend (`frontend/src/`)
| File | Responsibility |
| :--- | :--- |
| `api.js` | Thin `fetch` wrapper for all backend API endpoints. |
| `App.jsx` | Fetches summary, incidents, heatmap, and sleeping data on load; manages active tab, benchmark triggers, and selected cell modal. |
| `components/SummaryCards.jsx` | Displays **A1–A5** KPI cards, vendor PRB audit pills, stream throughput, and the **Run 1w vs 4w Benchmark** button. |
| `components/HeatmapView.jsx` | Renders all `480 × 576 = 276,480` cell-intervals on HTML5 `<canvas>` using horizontal run-length batching, Day 2 divider at slot `288`, filters, hover readout, and click-to-inspect. |
| `components/IncidentsView.jsx` | Displays planned/unplanned incidents with filters and a toggleable table of the 9 approved maintenance windows (IST → UTC) showing which window had no outage (`CHG-72947`). |
| `components/SleepingView.jsx` | Displays sleeping-cell suspect cards with Day 1 vs. Day 2 metrics, 24-hour SVG traffic comparison charts, and a control table of excluded nighttime-quiet cells. |
| `components/CellDetailModal.jsx` | Lazy-loads `/api/cell/:cellId` and renders 48-hour SVG line charts for Traffic (MB), RRC users, normalized PRB %, and availability (`avail_sec`). |

---

## 3. Streaming & Multi-Worker Pipeline Design

### Why Streaming + Bounded Backpressure
- `fs.createReadStream(kpiPath, { encoding: 'utf8', highWaterMark: 64 * 1024 })` paired with `readline.createInterface` iterates `kpi_5min.csv` **line by line**. The full CSV is never loaded into memory.
- Lines are grouped into small micro-batches of `STREAM_BATCH_SIZE = 500` (~25–30 KB each) to amortize `postMessage` IPC overhead across ~557 messages instead of 278,479 individual calls.
- **Backpressure:** `maxInFlight = Math.max(2, workerCount * 2)`. When all workers have 2 batches in flight, the `for await` loop pauses until a worker replies with `{ type: 'ack' }`.

### Map-Reduce Deduplication with Transferable Typed Arrays
Instead of allocating 278,479 JavaScript objects (heavy GC pressure), each worker holds a flat fixed-size matrix indexed by `idx = cellIdx * 576 + slot` (`276,480` slots):

| Array | Type | Bytes / Worker | Purpose |
| :--- | :--- | :---: | :--- |
| `ingestSeq` | `Float64Array` | 2.21 MB | Arrival order key (`-1` = empty slot) |
| `dlBytes` | `Float64Array` | 2.21 MB | Raw cumulative downlink byte counter (`NaN` = empty) |
| `prbRaw` | `Float64Array` | 2.21 MB | Raw vendor PRB reading (`NaN` = empty) |
| `rrcConn` | `Int32Array` | 1.11 MB | Connected users |
| `dropCalls` | `Int32Array` | 1.11 MB | Dropped calls |
| `callAttempts` | `Int32Array` | 1.11 MB | Call attempts |
| `availSec` | `Int16Array` | 0.55 MB | Seconds available (`0–300`, `-1` = empty) |

- **Total per worker:** ~10.5 MB of contiguous binary memory.
- On `flush`, each worker transfers its underlying `ArrayBuffer`s to the main thread with **zero-copy transfer** (`postMessage(msg, transferList)`).
- The reducer merges all worker buffers into one master table using **R1** (`seq > masterIngestSeq[k]`), resolving both intra-worker and cross-worker duplicates deterministically.

---

## 4. Rules & Data Integrity (R1–R7)

### R1 — Duplicates (`ingest_seq` wins)
- Key is `(cell_id, ts)` mapped to integer index `cellIdx * 576 + slot`.
- Highest `ingest_seq` overwrites earlier readings.
- **Result:** `278,479` raw rows → **`272,979`** clean readings (`5,500` duplicates removed: `1,437` local + `4,063` cross-worker).

### R2 — Late Rows (≤ 2 hours)
- Workers track `maxTsMsSeen` across arrival order and compute `maxOutOfOrderMs = max(maxTsMsSeen - tsMs)`.
- **Result:** Max observed out-of-order lag is **`115 min`**, inside R2's 120-minute bound.

### R3 — Traffic from Running Counter
- Per cell, clean readings are processed in ascending `slot` (time) order:
  - First valid reading for a cell → `volume = 0`
  - `current >= previous` → `volume = current - previous`
  - `current < previous` → counter restarted → `volume = current`
  - Empty/non-numeric `dl_bytes_total` values are skipped without resetting `previous` (`0` empty observed).
- Total bytes divided by `1_000_000_000` (`1 GB = 10⁹ B`).
- **Result:** `85` counter restarts detected; total traffic = **`62713.32 GB`**.

### R4 — Down Intervals
- A cell-interval is down **iff** a clean reading exists AND `avail_sec === 0`.
- Missing rows (`3,501` intervals) are marked `'2'` (grey) in the heatmap, never down.

### R5 — Incidents & Site Merging
- For each cell, contiguous down intervals of length `>= 2` form a cell outage run `[startSlot, endSlot]` (inclusive). Single-slot blips (`10` observed) are excluded.
- Cell runs are grouped by `site_id`, sorted by `startSlot`, and merged when `next.startSlot <= current.endSlot` (at least one shared 5-minute slot).
- Touching non-overlapping windows (e.g., `[10, 11]` and `[12, 13]`) stay separate.

### R6 — Planned vs. Unplanned
- `maintenance.csv` timestamps (`start_ist`, `end_ist`) are converted from IST (`UTC+05:30`) to UTC epoch ms by subtracting `330 * 60 * 1000`.
- An incident `[startMs, endMs)` is **planned** iff a maintenance window `[wStartMs, wEndMs)` for the same `site_id` satisfies `startMs >= wStartMs && endMs <= wEndMs` (fully contained).
- **Result:** `25` site incidents total (`8` planned, **`17` unplanned**). Window `CHG-72947` (`MH6008`) had no matching outage.

### R7 — PRB Utilisation & Dictionary Discrepancy
- The data dictionary states `ALPHA` and `CHARLIE` send percentages (`0–100`) and `BRAVO` sends a ratio (`0–1`).
- Empirical audit over all clean readings in `kpi_5min.csv`:
  - `ALPHA` (`102,979`): `[0, 99.5]`, mean `42.06` → percentage (`×1`)
  - `BRAVO` (`101,976`): `[0, 99.5]`, mean `41.971` → percentage (`×1`)
  - `CHARLIE` (`66,608`): `[0, 0.995]`, mean `0.4216`, `0` values `> 1` → ratio (`×100`)
- Empty values (`1,416`) are excluded from the average (`0` out-of-range after normalization).
- **Result:** Mean PRB = **`42.05%`**.

---

## 5. Sleeping-Cell Detection (`sleeping.js`)

For each cell on Day 2 (`slot = 288..575`), capped before `decommissioned_at` for decommissioned cells:
1. Find contiguous streaks where `hasReading && avail_sec > 0 && trafficBytes === 0 && rrc_conn === 0`.
2. Require sustained duration `>= 12` intervals (`60 minutes`).
3. Compare the Day-2 streak window `[startSlot, endSlot]` against the **same time-of-day window on Day 1** (`[startSlot - 288, endSlot - 288]`).
4. Flag as sleeping iff Day 1 was genuinely busy in that same window:
   - `day1ActiveCount >= 6` (active in at least 6 intervals)
   - `day1MeanRrc >= 5`
   - `day1TrafficMB / day1Count >= 5` MB per 5-minute interval

This cleanly isolates the **4 planted sleeping cells** with a >275× score gap over the next highest cell:
- `MH1416-1` (`BRAVO`, 265 min, Day 1 mean RRC `63.77`, score `33,848.72`)
- `MH9004-1` (`BRAVO`, 195 min, Day 1 mean RRC `58.31`, score `23,817.59`)
- `MH7748-2` (`CHARLIE`, 200 min, Day 1 mean RRC `40.10`, score `12,902.85`)
- `MH1921-3` (`CHARLIE`, 165 min, Day 1 mean RRC `30.61`, score `8,558.54`)
- Highest normal quiet-at-night cell: `MH4155-1` (Day 1 mean RRC `0.75`, score `30.70`) and `MH8315-2` (Day 1 mean RRC `0.13`, score `30.47`).

---

## 6. API Contract (`backend/src/server.js`)

Every JSON response (including 404/500 errors) passes through `sendJson()`, which injects top-level `"handover_ref": "NOC-8061"`.

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/health` | Liveness & pipeline readiness check. |
| `GET /api/summary` | Answers **A1–A5**, diagnostics, maintenance windows, vendor PRB audit, performance metrics, and cached benchmark. |
| `GET /api/incidents` | Site-merged incidents. Optional filters: `type`, `site`, `cluster`, `vendor`. |
| `GET /api/cells` | Metadata + summary stats for all 480 cells. Optional filters: `site`, `cluster`, `vendor`, `status`, `search`. |
| `GET /api/heatmap` | Compact `480` rows of `576`-character state strings (`'0'` available, `'1'` unplanned down, `'2'` missing, `'3'` planned down, `'4'` sleeping, `'5'` decommissioned). |
| `GET /api/sleeping` | Flagged suspects + top 15 candidates with Day 1 vs. Day 2 metrics and 24h hourly profiles. |
| `GET /api/cell/:cellId` | Full 576-slot time series, related incidents, and sleeping info for one cell. |
| `GET /api/benchmark` | Runs live 1-worker vs. 4-worker comparison (use `?cached=1` to return cached result). |

---

## 7. Performance Benchmark & Scaling

Measured with `node backend/src/benchmark.js --compare` on `kpi_5min.csv` (278,479 rows, ~18 MB):

| Workers | Throughput | Elapsed | Peak RSS | Speedup |
| :---: | :---: | :---: | :---: | :---: |
| **1 worker** | `1,281,695 rows/sec` | `217.3 ms` | `105.7 MB` | `1.00×` |
| **4 workers** | `1,693,736 rows/sec` | `164.4 ms` | `175.8 MB` | `1.32×` |

**Incremental Change Request Performance (`kpi_late.csv` + `MIN_INCIDENT_INTERVALS = 3`):**
- `kpi_late.csv` (`106` rows) streamed into the live/cached master store in `39.8 ms` (`reReadFullFeed = false`, `75` gaps filled, `31` readings replaced by higher `ingest_seq`).
- Post-change answers: **A6 = `62716.91 GB`**, **A7 = `15` unplanned incidents** (three 2-slot baseline outages excluded; `MH2466` 45-min outage added from `kpi_late.csv`).

---

## 8. Quick Guide for Live Change Requests

| If the change request alters... | Where to edit |
| :--- | :--- |
| Duplicate tie-breaker (R1) | `worker.js` (`seq <= prevSeq`) and `pipeline.js` merge loop |
| Traffic unit (e.g., GiB `1024³` vs GB `10⁹`) (R3) | `config.js` (`GB_DIVISOR`) |
| Counter restart rule / missing counter handling (R3) | `pipeline.js` R3 block |
| Minimum down intervals per incident or overlap rule (R5) | `pipeline.js` (`if (len >= 2)` and `run.startSlot > last.endSlot`) |
| Maintenance window grace period or timezone (R6) | `pipeline.js` (`startMs >= w.start_utc_ms && endMs <= w.end_utc_ms`) or `config.js` (`IST_OFFSET_MS`) |
| Vendor PRB multiplier / capping / range filter (R7) | `config.js` (`VENDOR_PRB_MULTIPLIER`) and `pipeline.js` R7 block |
| Sleeping-cell sensitivity / window length | `sleeping.js` (`intervals >= 12`, `day1MeanRrc >= 5`, `day1MeanTrafficPerSlotMB >= 5`) |
