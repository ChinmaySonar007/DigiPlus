# Limitations, Decisions & Live-Change Guide

---

## 1. What Was Intentionally Cut & Trade-Offs

| Decision | Trade-Off & Rationale |
| :--- | :--- |
| **In-memory typed arrays + binary snapshot (no SQLite/Postgres)** | Holds `480 × 576` slots in ~10.5 MB of contiguous RAM for fast recomputation (`<20 ms`) and `1.69M rows/s` throughput. Assumes the monitoring window fits a fixed slot grid rather than unbounded multi-year history. |
| **Zero-dependency Node `http` server (no Express/Fastify)** | Eliminates backend `npm install` and speeds up evaluation from `README.md`. Manual `URL` routing is sufficient for 9 endpoints. |
| **HTML5 `<canvas>` matrix instead of geographic tower map** | `cells.csv` contains cluster/site/vendor/band metadata but no GPS lat/lon coordinates. A run-length-batched `<canvas>` renders all `276,480` cell-intervals smoothly with hover/click inspection. |
| **Per-interval Day-1 baseline for sleeping cells (no ML model)** | Deterministic, explainable, and immune to false positives on quiet nighttime cells (`>275×` score gap between suspects and normal cells). Assumes Day 1 represents normal weekday/diurnal behavior at the same UTC hour. |
| **No authentication / login screen** | Matches the shift-handover specification (`"No login screen"`). |

---

## 2. Quick Guide for Live Code Changes

For the 10-minute walkthrough or a live rule change:

| To modify... | File & location |
| :--- | :--- |
| Minimum consecutive down intervals (`3`) | `backend/src/config.js` (`MIN_INCIDENT_INTERVALS`) |
| Traffic unit divisor (`1 GB = 1e9`) | `backend/src/config.js` (`GB_DIVISOR`) |
| Vendor PRB scaling (`ALPHA`, `BRAVO`, `CHARLIE`) | `backend/src/config.js` (`VENDOR_PRB_MULTIPLIER`) |
| Duplicate tie-breaker (R1) | `backend/src/worker.js` (`seq <= prevSeq`) & `backend/src/pipeline.js` |
| Counter restart / traffic math (R3) | `backend/src/pipeline.js` (`recomputeFromStore` R3 block) |
| Site incident overlap or maintenance containment (R5–R6) | `backend/src/pipeline.js` (`run.startSlot > last.endSlot`, `startMs >= w.start_utc_ms && endMs <= w.end_utc_ms`) |
| Sleeping-cell duration or Day-1 thresholds | `backend/src/sleeping.js` (`intervals >= 12`, `day1MeanRrc >= 5`, `day1MeanTrafficPerSlotMB >= 5`) |
| API response envelope (`handover_ref`) | `backend/src/server.js` (`sendJson()`) |
