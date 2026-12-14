import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  DAY2_START_SLOT,
  DEFAULT_PORT,
  DEFAULT_WORKERS,
  FEED_START_MS,
  FRONTEND_DIST_DIR,
  HANDOVER_REF,
  INTERVAL_MS,
  TOTAL_INTERVALS,
  VENDOR_PRB_MULTIPLIER,
} from './config.js';
import { formatUtcIso } from './loaders.js';
import { runPipeline } from './pipeline.js';

let pipelineState = null;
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
    sendJson(res, 200, {
      status: 'ok',
      ready: Boolean(pipelineState),
      workers: DEFAULT_WORKERS,
    });
    return;
  }

  if (!pipelineState) {
    sendJson(res, 503, { error: 'Pipeline is still initializing' });
    return;
  }

  if (pathname === '/api/summary') {
    sendJson(res, 200, {
      ...pipelineState.summary,
      benchmark: benchmarkCache,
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
    const r1 = await runPipeline({ workerCount: 1 });
    const r4 = await runPipeline({ workerCount: 4 });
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

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: `Unknown API route: ${pathname}` });
    return;
  }

  if (serveStaticFile(res, pathname)) return;

  sendJson(res, 404, {
    error: 'Not found. Build frontend or run Vite dev server for UI.',
  });
}

async function start() {
  console.log(`Starting NOC-8061 streaming pipeline (${DEFAULT_WORKERS} workers)...`);
  pipelineState = await runPipeline({ workerCount: DEFAULT_WORKERS });
  const { answers, performance: perf } = pipelineState.summary;
  console.log(
    `Pipeline ready in ${perf.durationMs} ms (${perf.rowsPerSec.toLocaleString()} rows/sec) | A1=${answers.A1_clean_readings}, A2=${answers.A2_total_traffic_gb} GB, A3=${answers.A3_unplanned_incidents}, A4=${answers.A4_mean_prb_pct}%, A5=${answers.A5_sleeping_cells || 'none'}`
  );

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error(err);
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    });
  });

  server.listen(DEFAULT_PORT, () => {
    console.log(`API server listening on http://localhost:${DEFAULT_PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
