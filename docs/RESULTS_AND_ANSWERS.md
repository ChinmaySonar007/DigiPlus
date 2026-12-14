# Verified Results & Answers (`A1` – `A7`)

All values below come directly from running `node backend/src/benchmark.js --compare` against `kpi_5min.csv`, `cells.csv`, `maintenance.csv`, and `kpi_late.csv`.

---

## 1. Final Answers Summary

| ID | Question | Answer | Scope |
| :---: | :--- | :--- | :--- |
| **A1** | Clean readings | **`272979`** | Baseline (`kpi_5min.csv`, R1) |
| **A2** | Total traffic, GB | **`62713.32`** | Baseline (`kpi_5min.csv`, R3) |
| **A3** | Unplanned incidents | **`17`** | Baseline (`kpi_5min.csv`, 2+ slots, R4–R6) |
| **A4** | Mean PRB, % | **`42.05`** | Baseline (`kpi_5min.csv`, R7) |
| **A5** | Sleeping cells | **`MH1416-1,MH1921-3,MH7748-2,MH9004-1`** | Day 2 (`slot >= 288`) |
| **A6** | Total traffic after change, GB | **`62716.91`** | Post-change (`kpi_late.csv` merged) |
| **A7** | Unplanned incidents after change | **`15`** | Post-change (`kpi_late.csv` + 3+ slots) |

---

## 2. Baseline Pipeline Diagnostics (`kpi_5min.csv`)

- **Raw rows read:** `278,479`
- **Clean readings (A1):** `272,979` (`5,500` duplicates removed: `1,437` worker-local + `4,063` cross-worker)
- **Data quality:** `0` unknown cells, `0` out-of-window rows, `0` malformed rows, `0` decommissioned readings after cutoff, `0` empty `dl_bytes_total`, `0` out-of-range PRB after vendor scaling
- **Missing intervals:** `3,501` (out of `480 × 576 = 276,480`)
- **Max out-of-order lag:** `115` minutes (within R2's 120-minute limit)
- **Traffic (A2):** `62713.32 GB` across `85` counter restarts
- **Incidents (A3):** `25` total (`8` planned, `17` unplanned); `10` single-interval down blips excluded (`478` total down intervals)

---

## 3. Vendor PRB Audit (Proving the Dictionary Error)

| Vendor | Clean PRB Count | Raw Min | Raw Max | Raw Mean | Raw Values > 1 | Applied Multiplier |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **ALPHA** | `102,979` | `0` | `99.5` | `42.06` | `102,801` | `1` |
| **BRAVO** | `101,976` | `0` | `99.5` | `41.971` | `101,725` | `1` |
| **CHARLIE** | `66,608` | `0` | `0.995` | `0.4216` | `0` | `100` |

- `1,416` clean readings had empty `prb_util` and were excluded per **R7**, yielding **A4 = `42.05%`**.

---

## 4. Change Request Delta (`A2→A6` and `A3→A7`)

- **Late rows (`kpi_late.csv`):** `106` rows streamed in `40.2 ms` (`reReadFullFeed = false`):
  - `75` missing gaps filled
  - `31` existing readings replaced by higher `ingest_seq`
  - `0` older rows ignored
  - Clean readings increased from `272,979` → `273,054`; total traffic increased from `62713.32` → **`62716.91 GB` (A6)**.
- **3-Slot Incident Rule (`MIN_INCIDENT_INTERVALS = 3`):**
  - Dropped `3` baseline 10-minute (2-slot) unplanned incidents: `MH3750` (`06:30–06:40Z`), `MH4807` (`09:40–09:50Z`), and `MH6326` (`19:15–19:25Z`).
  - Added `1` new 45-minute unplanned incident from `kpi_late.csv`: `MH2466` (`2026-12-08T14:45:00Z → 15:30:00Z`, cells `MH2466-1, MH2466-2, MH2466-3`).
  - All `8` planned incidents (`CHG-14794`, `CHG-79570`, `CHG-50422`, `CHG-98005`, `CHG-53345`, `CHG-83972`, `CHG-36118`, `CHG-31753`) were `30–80 min` (`6–16` slots) and remained planned.
  - Net unplanned incidents: `17 - 3 + 1 =` **`15` (A7)**.
