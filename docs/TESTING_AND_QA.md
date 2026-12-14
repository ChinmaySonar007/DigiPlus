# Testing & Quality Assurance

This project includes a zero-dependency automated test suite under `backend/test/` plus end-to-end CLI verification against the full dataset.

---

## 1. Automated Backend Test Suite (`backend/test/`)

Built with Node's built-in `node:test` and `node:assert/strict` using temporary synthetic CSV fixtures in `os.tmpdir()` (so tests run in any fresh clone without requiring the gitignored dataset files).

### How to Run
From the repository root (or inside `backend/`):
```bash
npm test
```

### Test Suites Implemented
| File | What Is Tested |
| :--- | :--- |
| [backend/test/loaders.test.js](../backend/test/loaders.test.js) | • `parseUtcIsoMs()` valid timestamps and malformed inputs (`NaN`)<br>• `parseIstToUtcMs()` IST (`UTC+05:30`) to UTC conversion across midnight (`2026-12-08 03:00 IST` → `2026-12-07T21:30:00Z`)<br>• `loadCells()` active & `decommissioned` parsing<br>• `loadMaintenanceWindows()` site indexing |
| [backend/test/rules.test.js](../backend/test/rules.test.js) | • Multi-worker streaming (`workerCount: 2`)<br>• **R1** duplicate tie-breaking by highest `ingest_seq`<br>• **R3** first-reading `0`, delta calculation, and counter restart recovery<br>• **R4–R6** consecutive down intervals, site overlap merging, and planned vs. unplanned matching<br>• **R7** vendor scaling (`ALPHA`/`BRAVO ×1`, `CHARLIE ×100`) and empty PRB exclusion<br>• `saveStoreSnapshot()` / `loadStoreSnapshot()` binary round-trip<br>• `applyLateFeed()` with `reReadFullFeed: false`, gap filling, older-`ingest_seq` rejection, and `minIncidentIntervals: 3` |
| [backend/test/sleeping.test.js](../backend/test/sleeping.test.js) | • Flags Day-2 available-idle cells (`avail_sec = 300`, `0` traffic, `0` RRC) that were busy at the same hour on Day 1<br>• Ignores cells that are quiet at the same hour on both days<br>• Ignores `decommissioned` cells after `decommissioned_at` |

---

## 2. Full-Dataset Verification Runs Observed

Verified via `node backend/src/benchmark.js --compare`:
- **Data integrity counters:** `0` unknown cells, `0` out-of-window rows, `0` malformed rows, `0` decommissioned readings after cutoff, `0` out-of-range PRB values after vendor normalization, `maxOutOfOrderMinutes = 115`.
- **Vendor PRB audit:** Empirically confirmed `ALPHA` (`0–99.5`), `BRAVO` (`0–99.5`), and `CHARLIE` (`0–0.995`).
- **Incremental change-request run:** Confirmed `kpi_late.csv` (`106` rows) merged in `40.2 ms` with `reReadFullFeed = false`, `75` gaps filled, `31` replacements, and `0` older rows ignored.
- **Deterministic answers:** Repeated `--compare` runs produced identical values for **A1–A7**.
