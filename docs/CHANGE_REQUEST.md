# Change Request Implementation (`kpi_late.csv` + 3-Interval Rule)

This document details how both parts of the live change request were implemented **without re-reading `kpi_5min.csv`**.

---

## 1. Requirements
1. **Late rows (`kpi_late.csv`):** Apply `106` rows from an offline collector arriving **more than 2 hours late**. Some fill missing gaps; some replace existing readings under **R1** (`highest ingest_seq wins`). Avoid re-reading `kpi_5min.csv`.
2. **New incident rule:** An incident now requires **3** consecutive down intervals in a row instead of **2**.
3. **Updated outputs:** Compute **A6** (total traffic, GB) and **A7** (unplanned incidents).

---

## 2. How Incremental Ingestion Works (No Full Re-Read)

### Architecture Refactor (`backend/src/pipeline.js`)
1. **Decoupled Ingestion & Computation:**
   - `streamCsvIntoStore()` streams any CSV (`kpi_5min.csv` or `kpi_late.csv`) through `worker_threads` and merges rows into an existing typed-array `store` via **R1**.
   - `recomputeFromStore()` recomputes **R3–R7**, incidents, sleeping cells, and heatmap directly from the in-memory `store` (~15–20 ms, zero disk reads of `kpi_5min.csv`).
2. **Binary Baseline Snapshot (`.cache/baseline-store.bin`):**
   - After streaming `kpi_5min.csv` once, `saveStoreSnapshot()` writes a ~10 MB binary dump of the 7 master typed arrays.
   - On subsequent CLI runs (`node backend/src/benchmark.js --late`) or server startups (`node backend/src/server.js`), `loadStoreSnapshot()` restores the master typed arrays directly from `.cache/baseline-store.bin`, streams **only** `kpi_late.csv` via `applyLateFeed()`, and runs `recomputeFromStore()`.
3. **Live Server Endpoint (`POST /api/apply-late`):**
   - When `kpi_late.csv` arrives while `server.js` is already running, `POST /api/apply-late` merges `kpi_late.csv` directly into `pipelineState._rawStore` in memory.

### Incident Rule Change (`backend/src/config.js` & `pipeline.js`)
- Set `MIN_INCIDENT_INTERVALS = 3` in `backend/src/config.js`.
- Replaced hardcoded `len >= 2` checks in `recomputeFromStore()` with `len >= minIncidentIntervals`.
- `worker.js` does not discard rows older than 2 hours, so `kpi_late.csv` rows >2h late are accepted cleanly.

---

## 3. Verified Impact

| Metric | Baseline (`2+` slots) | Post-Change (`kpi_late.csv` + `3+` slots) | Delta |
| :--- | :---: | :---: | :--- |
| Clean readings | `272,979` | `273,054` | `+75` gaps filled (`+31` R1 replacements) |
| Total traffic (GB) | `62713.32` (**A2**) | **`62716.91`** (**A6**) | `+3.59 GB` |
| Unplanned incidents | `17` (**A3**) | **`15`** (**A7**) | `-3` (2-slot baseline runs) `+1` (`MH2466` late outage) |
| Planned incidents | `8` | `8` | Unchanged |
| Mean PRB (%) | `42.05%` (**A4**) | `42.05%` | Unchanged |
