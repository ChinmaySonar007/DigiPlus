# API Reference (`backend/src/server.js`)

Base URL (default): `http://localhost:3001` (proxied at `/api` by Vite on `:5173`).

---

## Mandatory Output Contract

Every JSON document returned by the API—including `404` and `500` error responses—is serialized by `sendJson()` and includes the top-level field:

```json
{
  "handover_ref": "NOC-8061",
  ...
}
```

---

## Endpoints

### `GET /api/health`
Liveness and pipeline readiness check.
- **Response fields:** `handover_ref`, `status`, `ready`, `workers`, `minIncidentIntervals`, `lateApplied`.

### `GET /api/summary`
Returns **A1–A7**, diagnostic counts, maintenance windows, vendor PRB audit, performance metrics, `baselineAnswers`, `lateIngest` metadata, and cached benchmark (if run).

### `GET /api/incidents`
Returns merged site-level incidents sorted by start time.
- **Query params (optional):** `type` (`planned` | `unplanned`), `site`, `cluster`, `vendor`.
- **Response fields:** `handover_ref`, `count`, `minIncidentIntervals`, `plannedCount`, `unplannedCount`, `incidents`.

### `GET /api/cells`
Returns metadata and per-cell 48h summaries for all 480 cells.
- **Query params (optional):** `site`, `cluster`, `vendor`, `status`, `search` (matches `cell_id` or `site_id`).
- **Response fields:** `handover_ref`, `count`, `cells`.

### `GET /api/heatmap`
Returns the compact `480 × 576` cell-over-time state matrix.
- **State codes:** `'0'` = available, `'1'` = unplanned down, `'2'` = missing, `'3'` = planned down, `'4'` = sleeping, `'5'` = decommissioned.
- **Response fields:** `handover_ref`, `feedStartUtc`, `intervalMinutes` (`5`), `totalIntervals` (`576`), `day2StartSlot` (`288`), `legend`, `cells`, `rows` (480 strings of length 576).

### `GET /api/sleeping`
Returns flagged Day-2 sleeping cells and top 15 candidates with Day 1 vs. Day 2 metrics and 24-hour profiles.
- **Response fields:** `handover_ref`, `suspectCount`, `suspects`, `topCandidates`.

### `GET /api/cell/:cellId`
Returns full 576-interval time series (`tsUtc`, `present`, `stateCode`, `trafficBytes`, `prbPct`, `rrcConn`, `dropCalls`, `callAttempts`, `availSec`), related incidents, and sleeping info for one cell.
- Returns `404` JSON (with `"handover_ref": "NOC-8061"`) if `cellId` does not exist.

### `GET /api/benchmark`
Runs live 1-worker vs. 4-worker comparison on `kpi_5min.csv` (pass `?cached=1` to return cached result).
- **Response fields:** `handover_ref`, `oneWorker`, `fourWorkers`, `speedup`.

### `POST /api/apply-late`
Incrementally streams `kpi_late.csv` into the live in-memory store (if not already applied) and recomputes all metrics without re-reading `kpi_5min.csv`.
