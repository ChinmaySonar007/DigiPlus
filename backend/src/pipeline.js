import fs from 'node:fs';
import readline from 'node:readline';
import { Worker } from 'node:worker_threads';
import {
  CELLS_CSV_PATH,
  DEFAULT_WORKERS,
  FEED_START_MS,
  GB_DIVISOR,
  INTERVAL_MS,
  KPI_CSV_PATH,
  MAINTENANCE_CSV_PATH,
  STREAM_BATCH_SIZE,
  TOTAL_INTERVALS,
  VENDOR_PRB_MULTIPLIER,
} from './config.js';
import { formatIst, formatUtcIso, loadCells, loadMaintenanceWindows } from './loaders.js';
import { detectSleepingCells } from './sleeping.js';

const WORKER_URL = new URL('./worker.js', import.meta.url);

/**
 * Stream kpi_5min.csv row by row into N worker_threads, merge deduplicated
 * slots by highest ingest_seq (R1), and compute R2–R7 + sleeping-cell detection.
 */
export async function runPipeline({
  workerCount = DEFAULT_WORKERS,
  kpiPath = KPI_CSV_PATH,
  cellsPath = CELLS_CSV_PATH,
  maintenancePath = MAINTENANCE_CSV_PATH,
} = {}) {
  const t0 = performance.now();

  const { cells, cellIndexById } = loadCells(cellsPath);
  const { windows: maintenanceWindows, bySite: maintenanceBySite } =
    loadMaintenanceWindows(maintenancePath);

  const cellCount = cells.length;
  const slotCount = cellCount * TOTAL_INTERVALS;
  const cellIndexEntries = Array.from(cellIndexById.entries());

  // Spawn worker pool
  const workers = [];
  let inFlight = 0;
  let ackWaiter = null;
  const resultPromises = [];

  for (let w = 0; w < workerCount; w++) {
    const worker = new Worker(WORKER_URL, {
      workerData: {
        cellCount,
        totalIntervals: TOTAL_INTERVALS,
        feedStartMs: FEED_START_MS,
        intervalMs: INTERVAL_MS,
        cellIndexEntries,
      },
    });

    let resolveResult;
    let rejectResult;
    resultPromises.push(
      new Promise((res, rej) => {
        resolveResult = res;
        rejectResult = rej;
      })
    );

    worker.on('message', (msg) => {
      if (msg.type === 'ack') {
        inFlight--;
        if (ackWaiter) {
          const fn = ackWaiter;
          ackWaiter = null;
          fn();
        }
      } else if (msg.type === 'result') {
        resolveResult(msg);
      }
    });

    worker.on('error', rejectResult);
    workers.push(worker);
  }

  // Stream kpi_5min.csv row by row without loading the file into memory
  const stream = fs.createReadStream(kpiPath, {
    encoding: 'utf8',
    highWaterMark: 64 * 1024,
  });
  const rl = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
  });

  const maxInFlight = Math.max(2, workerCount * 2);
  let batch = [];
  let batchId = 0;
  let nextWorker = 0;
  let rawLineCount = 0;

  const dispatchBatch = async (lines) => {
    while (inFlight >= maxInFlight) {
      await new Promise((res) => {
        ackWaiter = res;
      });
    }
    inFlight++;
    const target = workers[nextWorker];
    nextWorker = (nextWorker + 1) % workerCount;
    target.postMessage({ type: 'batch', batchId: batchId++, lines });
  };

  for await (const line of rl) {
    if (!line) continue;
    rawLineCount++;
    if (rawLineCount === 1 && line.startsWith('ingest_seq,')) continue;
    batch.push(line);
    if (batch.length >= STREAM_BATCH_SIZE) {
      const toSend = batch;
      batch = [];
      await dispatchBatch(toSend);
    }
  }
  if (batch.length > 0) {
    await dispatchBatch(batch);
  }

  for (const w of workers) {
    w.postMessage({ type: 'flush' });
  }

  const workerResults = await Promise.all(resultPromises);
  await Promise.all(workers.map((w) => w.terminate()));

  // Reduce / Merge across workers (R1: highest ingest_seq wins)
  const masterIngestSeq = new Float64Array(slotCount);
  masterIngestSeq.fill(-1);
  const masterDlBytes = new Float64Array(slotCount);
  masterDlBytes.fill(NaN);
  const masterPrbRaw = new Float64Array(slotCount);
  masterPrbRaw.fill(NaN);
  const masterRrcConn = new Int32Array(slotCount);
  const masterDropCalls = new Int32Array(slotCount);
  const masterCallAttempts = new Int32Array(slotCount);
  const masterAvailSec = new Int16Array(slotCount);

  let totalRowsProcessed = 0;
  let unknownCellRows = 0;
  let outOfWindowRows = 0;
  let malformedRows = 0;
  let workerLocalDupes = 0;
  let crossWorkerDupes = 0;
  let maxOutOfOrderMs = 0;

  for (const wr of workerResults) {
    totalRowsProcessed += wr.stats.rowsProcessed;
    unknownCellRows += wr.stats.unknownCellRows;
    outOfWindowRows += wr.stats.outOfWindowRows;
    malformedRows += wr.stats.malformedRows;
    workerLocalDupes += wr.stats.localDuplicatesReplaced;
    if (wr.stats.maxOutOfOrderMs > maxOutOfOrderMs) {
      maxOutOfOrderMs = wr.stats.maxOutOfOrderMs;
    }

    const wSeq = new Float64Array(wr.ingestSeq);
    const wDl = new Float64Array(wr.dlBytes);
    const wPrb = new Float64Array(wr.prbRaw);
    const wRrc = new Int32Array(wr.rrcConn);
    const wDrop = new Int32Array(wr.dropCalls);
    const wAtt = new Int32Array(wr.callAttempts);
    const wAvail = new Int16Array(wr.availSec);

    for (let k = 0; k < slotCount; k++) {
      const seq = wSeq[k];
      if (seq < 0) continue;
      if (masterIngestSeq[k] >= 0) {
        crossWorkerDupes++;
        if (seq <= masterIngestSeq[k]) continue;
      }
      masterIngestSeq[k] = seq;
      masterDlBytes[k] = wDl[k];
      masterPrbRaw[k] = wPrb[k];
      masterRrcConn[k] = wRrc[k];
      masterDropCalls[k] = wDrop[k];
      masterCallAttempts[k] = wAtt[k];
      masterAvailSec[k] = wAvail[k];
    }
  }

  // Per-cell sequential metrics: R3 traffic, R4/R5 down runs, R7 PRB
  const slotTrafficBytes = new Float64Array(slotCount);
  let cleanReadings = 0;
  let totalTrafficBytes = 0;
  let restartCount = 0;
  let emptyDlBytesCount = 0;
  let emptyPrbCount = 0;
  let prbOutOfRangeCount = 0;
  let prbSum = 0;
  let prbCount = 0;
  let singleDownIntervals = 0;
  let totalDownIntervals = 0;
  let decommReadingsAfterCutoff = 0;

  const vendorPrbAudit = {
    ALPHA: { count: 0, min: Infinity, max: -Infinity, rawSum: 0, gt1Count: 0 },
    BRAVO: { count: 0, min: Infinity, max: -Infinity, rawSum: 0, gt1Count: 0 },
    CHARLIE: { count: 0, min: Infinity, max: -Infinity, rawSum: 0, gt1Count: 0 },
  };

  const siteOutages = new Map();
  const cellSummaries = [];

  for (let c = 0; c < cellCount; c++) {
    const cell = cells[c];
    const base = c * TOTAL_INTERVALS;
    const mult = VENDOR_PRB_MULTIPLIER[cell.vendor] ?? 1;
    const vAudit = vendorPrbAudit[cell.vendor];

    const decommSlot =
      cell.status === 'decommissioned' && cell.decommissioned_at_ms !== null
        ? Math.floor((cell.decommissioned_at_ms - FEED_START_MS) / INTERVAL_MS)
        : null;

    let hasPrevDl = false;
    let prevDl = 0;
    let cellTrafficBytes = 0;
    let cellRestarts = 0;
    let cellCleanReadings = 0;
    let cellDownIntervals = 0;
    let cellPrbSum = 0;
    let cellPrbCount = 0;
    let cellMaxRrc = 0;

    let downRunStart = -1;

    for (let s = 0; s < TOTAL_INTERVALS; s++) {
      const k = base + s;
      const hasReading = masterIngestSeq[k] >= 0;

      if (hasReading) {
        cleanReadings++;
        cellCleanReadings++;

        if (decommSlot !== null && s >= decommSlot) {
          decommReadingsAfterCutoff++;
        }

        // R3: Running counter traffic
        const dl = masterDlBytes[k];
        if (Number.isFinite(dl)) {
          let vol = 0;
          if (!hasPrevDl) {
            hasPrevDl = true;
            prevDl = dl;
            vol = 0;
          } else if (dl >= prevDl) {
            vol = dl - prevDl;
            prevDl = dl;
          } else {
            vol = dl;
            prevDl = dl;
            restartCount++;
            cellRestarts++;
          }
          slotTrafficBytes[k] = vol;
          cellTrafficBytes += vol;
          totalTrafficBytes += vol;
        } else {
          emptyDlBytesCount++;
        }

        // R7: PRB normalization & audit
        const rawPrb = masterPrbRaw[k];
        if (Number.isFinite(rawPrb)) {
          if (vAudit) {
            vAudit.count++;
            vAudit.rawSum += rawPrb;
            if (rawPrb < vAudit.min) vAudit.min = rawPrb;
            if (rawPrb > vAudit.max) vAudit.max = rawPrb;
            if (rawPrb > 1) vAudit.gt1Count++;
          }
          const pct = rawPrb * mult;
          if (pct < 0 || pct > 100) {
            prbOutOfRangeCount++;
          } else {
            prbSum += pct;
            prbCount++;
            cellPrbSum += pct;
            cellPrbCount++;
          }
        } else {
          emptyPrbCount++;
        }

        if (masterRrcConn[k] > cellMaxRrc) {
          cellMaxRrc = masterRrcConn[k];
        }
      }

      // R4 & R5: Down iff reading exists and avail_sec === 0
      const isDown = hasReading && masterAvailSec[k] === 0;
      if (isDown) {
        totalDownIntervals++;
        cellDownIntervals++;
        if (downRunStart === -1) downRunStart = s;
      } else if (downRunStart !== -1) {
        const len = s - downRunStart;
        if (len >= 2) {
          if (!siteOutages.has(cell.site_id)) siteOutages.set(cell.site_id, []);
          siteOutages.get(cell.site_id).push({
            cellIdx: c,
            cell_id: cell.cell_id,
            site_id: cell.site_id,
            cluster: cell.cluster,
            vendor: cell.vendor,
            band_mhz: cell.band_mhz,
            startSlot: downRunStart,
            endSlot: s - 1,
          });
        } else {
          singleDownIntervals++;
        }
        downRunStart = -1;
      }
    }

    if (downRunStart !== -1) {
      const len = TOTAL_INTERVALS - downRunStart;
      if (len >= 2) {
        if (!siteOutages.has(cell.site_id)) siteOutages.set(cell.site_id, []);
        siteOutages.get(cell.site_id).push({
          cellIdx: c,
          cell_id: cell.cell_id,
          site_id: cell.site_id,
          cluster: cell.cluster,
          vendor: cell.vendor,
          band_mhz: cell.band_mhz,
          startSlot: downRunStart,
          endSlot: TOTAL_INTERVALS - 1,
        });
      } else {
        singleDownIntervals++;
      }
    }

    cellSummaries.push({
      index: c,
      cell_id: cell.cell_id,
      site_id: cell.site_id,
      cluster: cell.cluster,
      vendor: cell.vendor,
      band_mhz: cell.band_mhz,
      status: cell.status,
      decommissioned_at: cell.decommissioned_at,
      cleanReadings: cellCleanReadings,
      totalTrafficGB: Number((cellTrafficBytes / GB_DIVISOR).toFixed(4)),
      restarts: cellRestarts,
      downIntervals: cellDownIntervals,
      meanPrbPct: cellPrbCount > 0 ? Number((cellPrbSum / cellPrbCount).toFixed(2)) : null,
      maxRrcConn: cellMaxRrc,
    });
  }

  // R5 & R6: Merge overlapping outages per site and classify against maintenance windows
  const incidents = [];
  let incidentIdSeq = 1;

  for (const [siteId, runs] of siteOutages.entries()) {
    runs.sort((a, b) => a.startSlot - b.startSlot || a.endSlot - b.endSlot);

    const merged = [];
    for (const run of runs) {
      const last = merged[merged.length - 1];
      if (!last || run.startSlot > last.endSlot) {
        merged.push({
          site_id: siteId,
          cluster: run.cluster,
          vendor: run.vendor,
          startSlot: run.startSlot,
          endSlot: run.endSlot,
          affectedCells: new Set([run.cell_id]),
          cellOutages: [run],
        });
      } else {
        if (run.endSlot > last.endSlot) last.endSlot = run.endSlot;
        last.affectedCells.add(run.cell_id);
        last.cellOutages.push(run);
      }
    }

    const siteWindows = maintenanceBySite.get(siteId) || [];

    for (const m of merged) {
      const startMs = FEED_START_MS + m.startSlot * INTERVAL_MS;
      const endMs = FEED_START_MS + (m.endSlot + 1) * INTERVAL_MS;

      const matchedWin = siteWindows.find(
        (w) => startMs >= w.start_utc_ms && endMs <= w.end_utc_ms
      );

      incidents.push({
        id: `INC-${String(incidentIdSeq++).padStart(3, '0')}`,
        site_id: siteId,
        cluster: m.cluster,
        vendor: m.vendor,
        cells: Array.from(m.affectedCells).sort(),
        cellCount: m.affectedCells.size,
        startSlot: m.startSlot,
        endSlot: m.endSlot,
        intervals: m.endSlot - m.startSlot + 1,
        durationMinutes: (m.endSlot - m.startSlot + 1) * 5,
        startUtc: formatUtcIso(startMs),
        endUtc: formatUtcIso(endMs),
        startIst: formatIst(startMs),
        endIst: formatIst(endMs),
        planned: Boolean(matchedWin),
        classification: matchedWin ? 'planned' : 'unplanned',
        maintenanceTicket: matchedWin ? matchedWin.ticket : null,
        maintenanceActivity: matchedWin ? matchedWin.activity : null,
        maintenanceWindow: matchedWin
          ? `${matchedWin.start_ist} – ${matchedWin.end_ist} IST`
          : null,
        cellOutages: m.cellOutages.map((co) => ({
          cell_id: co.cell_id,
          startSlot: co.startSlot,
          endSlot: co.endSlot,
        })),
      });
    }
  }

  incidents.sort((a, b) => a.startSlot - b.startSlot || a.site_id.localeCompare(b.site_id));

  const unplannedIncidents = incidents.filter((i) => !i.planned);
  const plannedIncidents = incidents.filter((i) => i.planned);

  // Sleeping cells (Day 2)
  const sleeping = detectSleepingCells({
    cells,
    masterIngestSeq,
    masterAvailSec,
    masterPrbRaw,
    masterRrcConn,
    masterCallAttempts,
    slotTrafficBytes,
  });

  // Build compact 480x576 heatmap strings:
  // '0'=ok, '1'=unplanned_down, '2'=missing, '3'=planned_down, '4'=sleeping, '5'=decommissioned
  const plannedCellSlots = new Set();
  for (const inc of plannedIncidents) {
    for (const co of inc.cellOutages) {
      const cIdx = cellIndexById.get(co.cell_id);
      if (cIdx === undefined) continue;
      for (let s = co.startSlot; s <= co.endSlot; s++) {
        plannedCellSlots.add(cIdx * TOTAL_INTERVALS + s);
      }
    }
  }

  const sleepingCellSlots = new Set();
  const sleepingSet = new Set(sleeping.suspects.map((s) => s.cell_id));
  for (const sup of sleeping.suspects) {
    const cIdx = cellIndexById.get(sup.cell_id);
    if (cIdx !== undefined) {
      for (let s = sup.startSlot; s <= sup.endSlot; s++) {
        sleepingCellSlots.add(cIdx * TOTAL_INTERVALS + s);
      }
    }
  }

  const heatmapRows = new Array(cellCount);
  for (let c = 0; c < cellCount; c++) {
    const cell = cells[c];
    const base = c * TOTAL_INTERVALS;
    const decommSlot =
      cell.status === 'decommissioned' && cell.decommissioned_at_ms !== null
        ? Math.floor((cell.decommissioned_at_ms - FEED_START_MS) / INTERVAL_MS)
        : null;

    const chars = new Array(TOTAL_INTERVALS);
    for (let s = 0; s < TOTAL_INTERVALS; s++) {
      const k = base + s;
      const hasReading = masterIngestSeq[k] >= 0;
      if (!hasReading) {
        chars[s] = decommSlot !== null && s >= decommSlot ? '5' : '2';
      } else if (masterAvailSec[k] === 0) {
        chars[s] = plannedCellSlots.has(k) ? '3' : '1';
      } else if (sleepingCellSlots.has(k)) {
        chars[s] = '4';
      } else {
        chars[s] = '0';
      }
    }
    heatmapRows[c] = chars.join('');
    cellSummaries[c].isSleeping = sleepingSet.has(cell.cell_id);
  }

  const durationMs = performance.now() - t0;
  const rowsPerSec = Math.round(totalRowsProcessed / (durationMs / 1000));
  const mem = process.memoryUsage();

  const totalTrafficGB = totalTrafficBytes / GB_DIVISOR;
  const meanPrbPct = prbCount > 0 ? prbSum / prbCount : 0;

  const vendorAuditFormatted = Object.fromEntries(
    Object.entries(vendorPrbAudit).map(([v, a]) => [
      v,
      {
        cleanPrbCount: a.count,
        rawMin: a.count > 0 ? Number(a.min.toFixed(4)) : null,
        rawMax: a.count > 0 ? Number(a.max.toFixed(4)) : null,
        rawMean: a.count > 0 ? Number((a.rawSum / a.count).toFixed(4)) : null,
        rawValuesAbove1: a.gt1Count,
        appliedMultiplier: VENDOR_PRB_MULTIPLIER[v],
      },
    ])
  );

  return {
    summary: {
      answers: {
        A1_clean_readings: cleanReadings,
        A2_total_traffic_gb: totalTrafficGB.toFixed(2),
        A3_unplanned_incidents: unplannedIncidents.length,
        A4_mean_prb_pct: meanPrbPct.toFixed(2),
        A5_sleeping_cells: sleeping.suspects.map((s) => s.cell_id).join(','),
      },
      counts: {
        rawRowsRead: totalRowsProcessed,
        cleanReadings,
        duplicatesRemoved: totalRowsProcessed - cleanReadings,
        workerLocalDupes,
        crossWorkerDupes,
        unknownCellRows,
        outOfWindowRows,
        malformedRows,
        totalCells: cellCount,
        totalIntervals: TOTAL_INTERVALS,
        missingIntervals: cellCount * TOTAL_INTERVALS - cleanReadings,
        totalIncidents: incidents.length,
        unplannedIncidents: unplannedIncidents.length,
        plannedIncidents: plannedIncidents.length,
        singleDownIntervalsExcluded: singleDownIntervals,
        totalDownIntervals,
        counterRestarts: restartCount,
        emptyDlBytesCount,
        emptyPrbCount,
        prbOutOfRangeCount,
        decommReadingsAfterCutoff,
        maxOutOfOrderMinutes: Number((maxOutOfOrderMs / 60_000).toFixed(1)),
      },
      maintenanceWindows,
      vendorPrbAudit: vendorAuditFormatted,
      performance: {
        workers: workerCount,
        durationMs: Number(durationMs.toFixed(1)),
        rowsPerSec,
        rssMB: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      },
    },
    incidents,
    cells: cellSummaries,
    heatmapRows,
    sleeping,
    // Keep typed buffers for /api/cell/:cellId inspection
    _rawStore: {
      cellIndexById,
      cells,
      masterIngestSeq,
      masterDlBytes,
      masterPrbRaw,
      masterRrcConn,
      masterDropCalls,
      masterCallAttempts,
      masterAvailSec,
      slotTrafficBytes,
    },
  };
}
