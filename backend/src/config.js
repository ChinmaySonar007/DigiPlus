import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '../..');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : ROOT_DIR;
export const KPI_CSV_PATH = process.env.KPI_CSV_PATH || path.join(DATA_DIR, 'kpi_5min.csv');
export const LATE_KPI_CSV_PATH = process.env.LATE_KPI_CSV_PATH || path.join(DATA_DIR, 'kpi_late.csv');
export const CELLS_CSV_PATH = process.env.CELLS_CSV_PATH || path.join(DATA_DIR, 'cells.csv');
export const MAINTENANCE_CSV_PATH = process.env.MAINTENANCE_CSV_PATH || path.join(DATA_DIR, 'maintenance.csv');
export const CACHE_DIR = process.env.CACHE_DIR || path.join(DATA_DIR, '.cache');
export const BASELINE_CACHE_PATH = path.join(CACHE_DIR, 'baseline-store.bin');
export const FRONTEND_DIST_DIR = path.join(ROOT_DIR, 'frontend', 'dist');

export const HANDOVER_REF = 'NOC-8061';
export const MIN_INCIDENT_INTERVALS = 3; // Change request: 3 consecutive down intervals (was 2)

export const FEED_START_MS = Date.UTC(2026, 11, 7, 0, 0, 0); // 2026-12-07T00:00:00Z
export const INTERVAL_MS = 5 * 60 * 1000; // 300,000 ms
export const TOTAL_INTERVALS = 576; // 48 hours * 12 intervals/hour
export const DAY2_START_SLOT = 288; // 2026-12-08T00:00:00Z
export const MAX_LATENESS_MS = 2 * 60 * 60 * 1000; // R2: 2 hours
export const GB_DIVISOR = 1_000_000_000; // R3: 1 GB = 1,000,000,000 bytes
export const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30

/**
 * Vendor PRB scaling verified against actual kpi_5min.csv readings.
 * Data dictionary claims BRAVO is 0..1 and ALPHA/CHARLIE are 0..100,
 * whereas the actual feed has CHARLIE in 0..1 and ALPHA/BRAVO in 0..100.
 */
export const VENDOR_PRB_MULTIPLIER = {
  ALPHA: 1,
  BRAVO: 1,
  CHARLIE: 100,
};

export const DEFAULT_WORKERS = 4;
export const STREAM_BATCH_SIZE = 500;
export const DEFAULT_PORT = Number(process.env.PORT || 3001);
