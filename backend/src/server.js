import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  BASELINE_CACHE_PATH,
  CELLS_CSV_PATH,
  DATA_DIR,
  DAY2_START_SLOT,
  DEFAULT_PORT,
  DEFAULT_WORKERS,
  FEED_START_MS,
  FRONTEND_DIST_DIR,
  HANDOVER_REF,
  INTERVAL_MS,
  KPI_CSV_PATH,
  LATE_KPI_CSV_PATH,
  MAINTENANCE_CSV_PATH,
  MIN_INCIDENT_INTERVALS,
  TOTAL_INTERVALS,
  VENDOR_PRB_MULTIPLIER,
} from './config.js';
import { formatUtcIso, loadCells, loadMaintenanceWindows } from './loaders.js';
import {
  applyLateFeed,
  loadStoreSnapshot,
  recomputeFromStore,
  runPipeline,
} from './pipeline.js';

let pipelineState = null;
let baselineAnswers = null;
let baselineCounts = null;
let benchmarkCache = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Every JSON document returned by the API includes top-level "handover_ref": "NOC-8061".
 */
function sendJson(res, statusCode, payload) {
  const body = JSON.stringify({
    handover_ref: HANDOVER_REF,
    ...payload,
  });
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function serveStaticFile(res, reqPath) {
  if (!fs.existsSync(FRONTEND_DIST_DIR)) return false;
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const fullPath = path.resolve(FRONTEND_DIST_DIR, '.' + safePath);
  if (!fullPath.startsWith(FRONTEND_DIST_DIR)) return false;

  let target = fullPath;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(FRONTEND_DIST_DIR, 'index.html');
    if (!fs.existsSync(target)) return false;
  }

  const ext = path.extname(target);
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
  return true;
}

function getCellSeries(cellId) {
  const store = pipelineState._rawStore;
  const cIdx = store.cellIndexById.get(cellId);
  if (cIdx === undefined) return null;

  const cell = pipelineState.cells[cIdx];
  const rawCell = store.cells[cIdx];
  const mult = VENDOR_PRB_MULTIPLIER[cell.vendor] ?? 1;
  const base = cIdx * TOTAL_INTERVALS;
  const rowCodeStr = pipelineState.heatmapRows[cIdx];
  const series = new Array(TOTAL_INTERVALS);

  for (let s = 0; s < TOTAL_INTERVALS; s++) {
    const k = base + s;
    const hasReading = store.masterIngestSeq[k] >= 0;
    const rawPrb = store.masterPrbRaw[k];
    series[s] = {
      slot: s,
      tsUtc: formatUtcIso(FEED_START_MS + s * INTERVAL_MS),
      present: hasReading,
      stateCode: rowCodeStr[s],
      trafficBytes: hasReading ? store.slotTrafficBytes[k] : null,
      prbPct:
        hasReading && Number.isFinite(rawPrb)
          ? Number((rawPrb * mult).toFixed(2))
          : null,
      rrcConn: hasReading ? store.masterRrcConn[k] : null,
      dropCalls: hasReading ? store.masterDropCalls[k] : null,
      callAttempts: hasReading ? store.masterCallAttempts[k] : null,
      availSec: hasReading ? store.masterAvailSec[k] : null,
    };
  }

  const relatedIncidents = pipelineState.incidents.filter((inc) =>
    inc.cells.includes(cellId)
  );
  const sleepingInfo =
    pipelineState.sleeping.topCandidates.find((c) => c.cell_id === cellId) || null;

  return {
    cell: { ...cell, decommissioned_at_ms: rawCell.decommissioned_at_ms },
    relatedIncidents,
    sleepingInfo,
    series,
  };
}

const ALLOWED_UPLOAD_FILES = {
  'kpi_5min.csv': KPI_CSV_PATH,
  'kpi_late.csv': LATE_KPI_CSV_PATH,
  'cells.csv': CELLS_CSV_PATH,
  'maintenance.csv': MAINTENANCE_CSV_PATH,
};

function getMissingRequiredCsvs() {
  const missing = [];
  if (!fs.existsSync(KPI_CSV_PATH)) missing.push('kpi_5min.csv');
  if (!fs.existsSync(CELLS_CSV_PATH)) missing.push('cells.csv');
  if (!fs.existsSync(MAINTENANCE_CSV_PATH)) missing.push('maintenance.csv');
  return missing;
}

async function initializePipeline() {
  const missing = getMissingRequiredCsvs();
  if (missing.length > 0) {
    pipelineState = null;
    baselineAnswers = null;
    baselineCounts = null;
    return { ready: false, missingFiles: missing };
  }

  const cachedStore = loadStoreSnapshot(BASELINE_CACHE_PATH);
  if (cachedStore) {
    console.log('Loaded baseline snapshot from .cache/baseline-store.bin (skipped re-reading kpi_5min.csv)...');
    const { cells, cellIndexById } = loadCells(CELLS_CSV_PATH);
    const { windows: maintenanceWindows, bySite: maintenanceBySite } =
      loadMaintenanceWindows(MAINTENANCE_CSV_PATH);
    pipelineState = recomputeFromStore({
      store: cachedStore,
      cells,
      cellIndexById,
      maintenanceWindows,
      maintenanceBySite,
      minIncidentIntervals: 2,
      workerCount: DEFAULT_WORKERS,
    });
  } else {
    console.log(`Starting NOC-8061 streaming pipeline (${DEFAULT_WORKERS} workers)...`);
    pipelineState = await runPipeline({
      workerCount: DEFAULT_WORKERS,
      minIncidentIntervals: 2,
      saveSnapshot: true,
    });
  }

  baselineAnswers = { ...pipelineState.summary.answers };
  baselineCounts = { ...pipelineState.summary.counts };

  if (fs.existsSync(LATE_KPI_CSV_PATH)) {
    console.log('Applying incremental change request (kpi_late.csv + 3-interval incident rule)...');
    const store = pipelineState._rawStore;
    pipelineState = await applyLateFeed({
      store,
      cells: store.cells,
      cellIndexById: store.cellIndexById,
      maintenanceWindows: store.maintenanceWindows,
      maintenanceBySite: store.maintenanceBySite,
      lateKpiPath: LATE_KPI_CSV_PATH,
      workerCount: DEFAULT_WORKERS,
      minIncidentIntervals: MIN_INCIDENT_INTERVALS,
    });
  }

  const { answers, performance: perf, lateIngest } = pipelineState.summary;
  console.log(
    `Ready (${perf.durationMs} ms) | Baseline A1=${baselineAnswers.A1_clean_readings}, A2=${baselineAnswers.A2_total_traffic_gb} GB, A3=${baselineAnswers.A3_unplanned_incidents}, A4=${baselineAnswers.A4_mean_prb_pct}%, A5=${baselineAnswers.A5_sleeping_cells}`
  );
  if (lateIngest?.applied) {
    console.log(
      `Change Request Applied (${lateIngest.rowsRead} late rows, ${lateIngest.gapsFilled} gaps filled, ${lateIngest.readingsReplaced} replaced) | A6=${answers.A6_total_traffic_gb} GB, A7=${answers.A7_unplanned_incidents}`
    );
  }
  return { ready: true, missingFiles: [] };
}

async function handleRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  if (pathname === '/api/health') {
    const missingFiles = getMissingRequiredCsvs();
    sendJson(res, 200, {
      status: pipelineState ? 'ok' : 'awaiting_data',
      ready: Boolean(pipelineState),
      dataDir: DATA_DIR,
      missingFiles,
      hasLateFile: fs.existsSync(LATE_KPI_CSV_PATH),
      workers: DEFAULT_WORKERS,
      minIncidentIntervals: pipelineState?.summary?.minIncidentIntervals ?? MIN_INCIDENT_INTERVALS,
      lateApplied: Boolean(pipelineState?.summary?.lateIngest?.applied),
    });
    return;
  }

  if (pathname.startsWith('/api/upload/') && req.method === 'POST') {
    const filename = decodeURIComponent(pathname.slice('/api/upload/'.length));
    const targetPath = ALLOWED_UPLOAD_FILES[filename];
    if (!targetPath) {
      sendJson(res, 400, { error: `Unsupported filename: ${filename}` });
      return;
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    let bytesReceived = 0;
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(targetPath);
      req.on('data', (chunk) => {
        bytesReceived += chunk.length;
      });
      req.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      req.pipe(ws);
    });
    sendJson(res, 200, { uploaded: filename, bytesReceived, dataDir: DATA_DIR });
    return;
  }

  if (pathname === '/api/reload' && req.method === 'POST') {
    const status = await initializePipeline();
    sendJson(res, status.ready ? 200 : 400, status);
    return;
  }

  if (!pathname.startsWith('/api/')) {
    if (serveStaticFile(res, pathname)) return;
    sendJson(res, 404, {
      error: 'Not found. Build frontend or run Vite dev server for UI.',
    });
    return;
  }

  if (!pipelineState) {
    sendJson(res, 503, {
      error: 'Awaiting dataset CSV files',
      dataDir: DATA_DIR,
      missingFiles: getMissingRequiredCsvs(),
    });
    return;
  }

  if (pathname === '/api/summary') {
    sendJson(res, 200, {
      ...pipelineState.summary,
      baselineAnswers,
      baselineCounts,
      benchmark: benchmarkCache,
    });
    return;
  }

  if (pathname === '/api/apply-late' && req.method === 'POST') {
    if (!fs.existsSync(LATE_KPI_CSV_PATH)) {
      sendJson(res, 404, { error: 'kpi_late.csv not found in workspace root' });
      return;
    }
    if (pipelineState.summary?.lateIngest?.applied) {
      sendJson(res, 200, {
        alreadyApplied: true,
        ...pipelineState.summary,
        baselineAnswers,
      });
      return;
    }
    const store = pipelineState._rawStore;
    pipelineState = await applyLateFeed({
      store,
      cells: store.cells,
      cellIndexById: store.cellIndexById,
      maintenanceWindows: store.maintenanceWindows,
      maintenanceBySite: store.maintenanceBySite,
      lateKpiPath: LATE_KPI_CSV_PATH,
      workerCount: DEFAULT_WORKERS,
      minIncidentIntervals: MIN_INCIDENT_INTERVALS,
    });
    sendJson(res, 200, {
      alreadyApplied: false,
      ...pipelineState.summary,
      baselineAnswers,
    });
    return;
  }

  if (pathname === '/api/incidents') {
    const type = reqUrl.searchParams.get('type');
    const site = reqUrl.searchParams.get('site');
    const cluster = reqUrl.searchParams.get('cluster');
    const vendor = reqUrl.searchParams.get('vendor');

    let list = pipelineState.incidents;
    if (type === 'planned') list = list.filter((i) => i.planned);
    else if (type === 'unplanned') list = list.filter((i) => !i.planned);
    if (site) list = list.filter((i) => i.site_id === site);
    if (cluster) list = list.filter((i) => i.cluster === cluster);
    if (vendor) list = list.filter((i) => i.vendor === vendor);

    sendJson(res, 200, {
      count: list.length,
      minIncidentIntervals: pipelineState.summary.minIncidentIntervals,
      plannedCount: list.filter((i) => i.planned).length,
      unplannedCount: list.filter((i) => !i.planned).length,
      incidents: list,
    });
    return;
  }

  if (pathname === '/api/cells') {
    const site = reqUrl.searchParams.get('site');
    const cluster = reqUrl.searchParams.get('cluster');
    const vendor = reqUrl.searchParams.get('vendor');
    const status = reqUrl.searchParams.get('status');
    const search = reqUrl.searchParams.get('search')?.trim().toUpperCase();

    let list = pipelineState.cells;
    if (site) list = list.filter((c) => c.site_id === site);
    if (cluster) list = list.filter((c) => c.cluster === cluster);
    if (vendor) list = list.filter((c) => c.vendor === vendor);
    if (status) list = list.filter((c) => c.status === status);
    if (search) {
      list = list.filter(
        (c) => c.cell_id.includes(search) || c.site_id.includes(search)
      );
    }

    sendJson(res, 200, { count: list.length, cells: list });
    return;
  }

  if (pathname === '/api/heatmap') {
    sendJson(res, 200, {
      feedStartUtc: formatUtcIso(FEED_START_MS),
      intervalMinutes: 5,
      totalIntervals: TOTAL_INTERVALS,
      day2StartSlot: DAY2_START_SLOT,
      legend: {
        '0': 'available',
        '1': 'unplanned_down',
        '2': 'missing',
        '3': 'planned_down',
        '4': 'sleeping',
        '5': 'decommissioned',
        '6': 'partially_available',
      },
      cells: pipelineState.cells.map((c) => ({
        cell_id: c.cell_id,
        site_id: c.site_id,
        cluster: c.cluster,
        vendor: c.vendor,
        band_mhz: c.band_mhz,
        status: c.status,
        isSleeping: c.isSleeping,
        downIntervals: c.downIntervals,
        totalTrafficGB: c.totalTrafficGB,
      })),
      rows: pipelineState.heatmapRows,
    });
    return;
  }

  if (pathname === '/api/sleeping') {
    sendJson(res, 200, {
      suspectCount: pipelineState.sleeping.suspects.length,
      suspects: pipelineState.sleeping.suspects,
      topCandidates: pipelineState.sleeping.topCandidates,
    });
    return;
  }

  if (pathname.startsWith('/api/cell/')) {
    const cellId = decodeURIComponent(pathname.slice('/api/cell/'.length));
    const detail = getCellSeries(cellId);
    if (!detail) {
      sendJson(res, 404, { error: `Unknown cell_id: ${cellId}` });
      return;
    }
    sendJson(res, 200, detail);
    return;
  }

  if (pathname === '/api/benchmark') {
    if (reqUrl.searchParams.get('cached') === '1' && benchmarkCache) {
      sendJson(res, 200, benchmarkCache);
      return;
    }
    const r1 = await runPipeline({ workerCount: 1, saveSnapshot: false });
    const r4 = await runPipeline({ workerCount: 4, saveSnapshot: false });
    benchmarkCache = {
      oneWorker: r1.summary.performance,
      fourWorkers: r4.summary.performance,
      speedup: Number(
        (r4.summary.performance.rowsPerSec / r1.summary.performance.rowsPerSec).toFixed(2)
      ),
    };
    sendJson(res, 200, benchmarkCache);
    return;
  }

  sendJson(res, 404, { error: `Unknown API route: ${pathname}` });
}

async function start() {
  const initRes = await initializePipeline();
  if (!initRes.ready) {
    console.warn(
      `Awaiting CSV files in ${DATA_DIR} (missing: ${initRes.missingFiles.join(', ')}). Upload via /api/upload/:filename or place them in ${DATA_DIR} and POST /api/reload.`
    );
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error(err);
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    });
  });

  const host = process.env.HOST || '0.0.0.0';
  server.listen(DEFAULT_PORT, host, () => {
    console.log(`API server listening on http://${host}:${DEFAULT_PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
