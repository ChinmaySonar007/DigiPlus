# Backend Test Suite

Zero-dependency unit and integration tests using Node.js built-in `node:test` and `node:assert/strict`.

## Running Tests
```bash
npm test
# or directly:
node --test "backend/test/*.test.js"
```

## What Is Tested

| File | Coverage |
| :--- | :--- |
| `loaders.test.js` | UTC ISO parsing, IST (`UTC+05:30`) → UTC conversion across midnight, `cells.csv` decommissioned metadata parsing, and `maintenance.csv` site indexing. |
| `rules.test.js` | Multi-worker streaming pipeline (`workerCount: 2`), **R1** duplicate tie-breaking by `ingest_seq`, **R3** running counter traffic + counter restarts, **R4–R6** down intervals + site overlap merging + IST→UTC maintenance classification, **R7** vendor PRB scaling (`ALPHA`/`BRAVO ×1`, `CHARLIE ×100`) & empty exclusion, binary snapshot save/load round-trip, and incremental `kpi_late.csv` merge (`reReadFullFeed: false`) under the `3`-interval rule. |
| `sleeping.test.js` | Day-2 sleeping-cell detection against Day-1 same-hour baselines, plus exclusion of normally quiet cells and decommissioned cells after `decommissioned_at`. |
