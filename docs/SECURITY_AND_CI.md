# Security, Data Hygiene & CI Notes

---

## 1. Dataset Privacy & `.gitignore` Rules

Per project rules, the generated roll-number dataset files and binary caches are **never committed** to Git. [.gitignore](../.gitignore) excludes:
- `kpi_5min.csv`
- `kpi_late.csv`
- `cells.csv`
- `maintenance.csv`
- `.cache/` (binary snapshot store)
- `node_modules/`, `frontend/node_modules/`, `frontend/dist/`
- `.env`, `*.log`, `.DS_Store`

Always verify with `git status` before pushing.

---

## 2. Backend Security & Defensive Coding

- **Zero external runtime dependencies in `backend/`:** Uses only Node.js built-ins (`node:fs`, `node:readline`, `node:worker_threads`, `node:http`, `node:path`), eliminating third-party supply-chain risk on the server.
- **Static File Path-Traversal Guard ([server.js](../backend/src/server.js)):**
  - `serveStaticFile()` resolves requested paths against `FRONTEND_DIST_DIR` and enforces `fullPath.startsWith(FRONTEND_DIST_DIR)` before reading from disk.
- **Input & Bounds Validation:**
  - `worker.js` rejects malformed CSV lines, unknown `cell_id`s, out-of-window timestamps, and non-finite/negative `ingest_seq` (`!Number.isFinite(seq) || seq < 0`) so corrupt rows cannot overwrite valid state.
  - `loadStoreSnapshot()` in `pipeline.js` wraps binary cache reads in `try/catch` and verifies byte lengths before allocating typed arrays, falling back cleanly to re-streaming `kpi_5min.csv` if a cache file is truncated.
- **Authentication:** No login screen is implemented, matching the explicit specification (`"No login screen"`).

---

## 3. Continuous Integration & Verification

- No `.github/workflows/` pipeline file is included in this repository; tests and benchmarks are run locally using:
  - `npm test` (runs `backend/test/*.test.js` with synthetic fixtures—works even without the gitignored CSVs)
  - `node backend/src/benchmark.js --compare` (requires local CSVs)
- Adding a GitHub Actions workflow only needs `actions/setup-node` (Node 20+) followed by `npm test` and `npm --prefix frontend install && npm --prefix frontend run build`.
