# Business Rules & Data Integrity (`R1` – `R7`)



This document specifies how rules **R1–R7**, maintenance windows, 
decommissioning, and the data dictionary discrepancy are implemented.

---

## 1. Rule-by-Rule Specification

### R1 — Deduplication (`ingest_seq` wins)
- **Rule:** One reading per `(cell_id, ts)`. If multiple rows share the same cell and 5-minute interval, the row with the **highest numeric `ingest_seq`** wins.
- **Implementation:** Performed twice—locally inside `worker.js` as rows stream in, and globally in `pipeline.js` when merging worker `ArrayBuffer`s (or when merging `kpi_late.csv` onto the master store):
  ```js
  if (seq <= store.masterIngestSeq[k]) continue;
  ```
- **Guard:** Non-finite or negative `ingest_seq` values are counted as `malformedRows` and rejected.

### R2 — Late Rows
- **Rule:** Baseline feed rows arrive up to **2 hours (`120 min`)** after their interval `ts`. Under the change request, `kpi_late.csv` contains rows arriving **more than 2 hours late**.
- **Implementation:** Workers track `maxTsMsSeen - tsMs` in arrival order for diagnostics (`maxOutOfOrderMinutes = 115` on `kpi_5min.csv`). Valid slots within the 48-hour window (`0..575`) are never dropped based on arrival lag, so `kpi_late.csv` merges seamlessly under R1.

### R3 — Downlink Traffic Volume (`dl_bytes_total`)
- **Rule:** `dl_bytes_total` is a cumulative running counter per cell in ascending time order:
  - Cell's **first** clean reading → `volume = 0`
  - `current >= previous` → `volume = current - previous`
  - `current < previous` (counter restarted) → `volume = current`
  - `1 GB = 1,000,000,000 bytes` (`1e9`)
- **Edge case:** Non-numeric/empty `dl_bytes_total` values are skipped without resetting `previous`.

### R4 — Down Status
- **Rule:** A cell is down **only** when a clean reading exists for that interval and `avail_sec === 0`.
- **Missing vs. Down:** A missing row (`masterIngestSeq[k] < 0`) is classified as `missing` (grey), **never** down, and breaks any active consecutive down run.

### R5 — Incidents & Site-Level Merging
- **Rule:**
  - **Baseline:** `2` or more consecutive down intervals for a cell (`MIN_INCIDENT_INTERVALS = 2`).
  - **Post-Change Request:** `3` or more consecutive down intervals for a cell (`MIN_INCIDENT_INTERVALS = 3`).
- **Site Overlap Merging:** Cell-level outage runs `[startSlot, endSlot]` are grouped by `site_id`, sorted by `startSlot`, and merged whenever `next.startSlot <= current.endSlot` (at least one shared 5-minute interval). Touching non-overlapping outages (e.g., `[10, 12]` and `[13, 15]`) remain separate incidents.

### R6 — Planned vs. Unplanned Classification
- **Rule:** `maintenance.csv` windows use **India Standard Time (IST = UTC+05:30)**.
  - Converted to UTC via `Date.UTC(...) - 330 * 60 * 1000`.
  - A merged site incident `[startMs, endMs)` is **planned** iff a maintenance window `[wStartMs, wEndMs)` for that `site_id` fully contains it:
    ```js
    startMs >= w.start_utc_ms && endMs <= w.end_utc_ms
    ```
  - All other incidents (including partial overlaps outside a window) are **unplanned**.
  - Approved windows with no matching outage (e.g., `CHG-72947` on `MH6008`) do not create synthetic incidents.

### R7 — PRB Utilisation (%) & Data Dictionary Discrepancy
- **Rule:** PRB utilisation is normalized to `0–100%`, excluding empty values from the mean.
- **Dictionary Bug Found:**
  - Dictionary stated: `ALPHA` & `CHARLIE` = percentage (`0–100`), `BRAVO` = ratio (`0–1`).
  - Data reality: `ALPHA` (`0–99.5`) and `BRAVO` (`0–99.5`) send percentages (`×1`), whereas `CHARLIE` (`0–0.995`, zero values `> 1`) sends a `0–1` ratio (`×100`).

---

## 2. Decommissioned Cells

`cells.csv` marks 6 cells as `decommissioned` with UTC `decommissioned_at` timestamps (`MH4259-2`, `MH1153-2`, `MH9985-2`, `MH1362-1`, `MH7116-3`, `MH1183-2`).
- Verified `decommReadingsAfterCutoff = 0` (all 6 stopped cleanly at their `decommissioned_at` timestamp).
- Intervals at or after `decommissioned_at` are marked `'5'` (decommissioned) in the heatmap and excluded from sleeping-cell detection.
