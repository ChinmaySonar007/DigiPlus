import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Worker } from 'node:worker_threads';
import {
  BASELINE_CACHE_PATH,
  CACHE_DIR,
  CELLS_CSV_PATH,
  DEFAULT_WORKERS,
  FEED_START_MS,
  GB_DIVISOR,
  INTERVAL_MS,
  KPI_CSV_PATH,
  MAINTENANCE_CSV_PATH,
  MIN_INCIDENT_INTERVALS,
  STREAM_BATCH_SIZE,
  TOTAL_INTERVALS,
  VENDOR_PRB_MULTIPLIER,
} from './config.js';
import { formatIst, formatUtcIso, loadCells, loadMaintenanceWindows } from './loaders.js';
import { detectSleepingCells } from './sleeping.js';

const WORKER_URL = new URL('./worker.js', import.meta.url);

export function createEmptyStore(cellCount) {
  const slotCount = cellCount * TOTAL_INTERVALS;
  const masterIngestSeq = new Float64Array(slotCount);
  masterIngestSeq.fill(-1);
  const masterDlBytes = new Float64Array(slotCount);
  masterDlBytes.fill(NaN);
  const masterPrbRaw = new Float64Array(slotCount);
  masterPrbRaw.fill(NaN);

  return {
    cellCount,
    slotCount,
    masterIngestSeq,
    masterDlBytes,
    masterPrbRaw,
    masterRrcConn: new Int32Array(slotCount),
    masterDropCalls: new Int32Array(slotCount),
    masterCallAttempts: new Int32Array(slotCount),
    masterAvailSec: new Int16Array(slotCount),
    meta: {
      rawRowsRead: 0,
      workerLocalDupes: 0,
      crossWorkerDupes: 0,
      unknownCellRows: 0,
      outOfWindowRows: 0,
      malformedRows: 0,
      maxOutOfOrderMs: 0,
      lateRowsRead: 0,
      lateGapsFilled: 0,
      lateReadingsReplaced: 0,
      lateIgnoredOlderSeq: 0,
    },
  };
}

/**
 * Stream a CSV file row-by-row into N worker_threads and merge into `store`
 * using R1 (highest ingest_seq wins). Never loads the full CSV into memory.
 */
export async function streamCsvIntoStore({
  csvPath,
  cellIndexById,
  store,
  workerCount = DEFAULT_WORKERS,
  isLateFeed = false,
}) {
  const t0 = performance.now();
  const { cellCount, slotCount } = store;
  const cellIndexEntries = Array.from(cellIndexById.entries());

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

  const stream = fs.createReadStream(csvPath, {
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

  let batchRowsRead = 0;
  let gapsFilled = 0;
  let readingsReplaced = 0;
  let ignoredOlderSeq = 0;

  for (const wr of workerResults) {
    batchRowsRead += wr.stats.rowsProcessed;
    store.meta.rawRowsRead += wr.stats.rowsProcessed;
    store.meta.unknownCellRows += wr.stats.unknownCellRows;
    store.meta.outOfWindowRows += wr.stats.outOfWindowRows;
    store.meta.malformedRows += wr.stats.malformedRows;
    store.meta.workerLocalDupes += wr.stats.localDuplicatesReplaced;
    if (wr.stats.maxOutOfOrderMs > store.meta.maxOutOfOrderMs) {
      store.meta.maxOutOfOrderMs = wr.stats.maxOutOfOrderMs;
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

      const hadPrior = store.masterIngestSeq[k] >= 0;
      if (hadPrior) {
        if (!isLateFeed) store.meta.crossWorkerDupes++;
        if (seq <= store.masterIngestSeq[k]) {
          if (isLateFeed) ignoredOlderSeq++;
          continue;
        }
        if (isLateFeed) readingsReplaced++;
      } else if (isLateFeed) {
        gapsFilled++;
      }

      store.masterIngestSeq[k] = seq;
      store.masterDlBytes[k] = wDl[k];
      store.masterPrbRaw[k] = wPrb[k];
      store.masterRrcConn[k] = wRrc[k];
      store.masterDropCalls[k] = wDrop[k];
      store.masterCallAttempts[k] = wAtt[k];
      store.masterAvailSec[k] = wAvail[k];
    }
  }

  if (isLateFeed) {
    store.meta.lateRowsRead += batchRowsRead;
    store.meta.lateGapsFilled += gapsFilled;
    store.meta.lateReadingsReplaced += readingsReplaced;
    store.meta.lateIgnoredOlderSeq += ignoredOlderSeq;
  }

  const durationMs = performance.now() - t0;
  return {
    rowsRead: batchRowsRead,
    gapsFilled,
    readingsReplaced,
    ignoredOlderSeq,
    durationMs: Number(durationMs.toFixed(1)),
    rowsPerSec: batchRowsRead > 0 ? Math.round(batchRowsRead / (durationMs / 1000)) : 0,
  };
}

/**
 * Recompute all KPIs (R3–R7), site-merged incidents, sleeping cells, and heatmap
 * directly from the in-memory `store` without re-reading kpi_5min.csv.
 */
export function recomputeFromStore({
  store,
  cells,
  cellIndexById,
  maintenanceWindows,
  maintenanceBySite,
  minIncidentIntervals = MIN_INCIDENT_INTERVALS,
  workerCount = DEFAULT_WORKERS,
  streamDurationMs = 0,
  streamRowsRead = store.meta.rawRowsRead,
  lateIngest = null,
}) {
  const t0 = performance.now();
  const {
    cellCount,
    slotCount,
    masterIngestSeq,
    masterDlBytes,
    masterPrbRaw,
    masterRrcConn,
    masterDropCalls,
    masterCallAttempts,
    masterAvailSec,
    meta,
  } = store;

  const slotTrafficBytes = new Float64Array(slotCount);
  let cleanReadings = 0;
  let totalTrafficBytes = 0;
  let restartCount = 0;
  let emptyDlBytesCount = 0;
  let emptyPrbCount = 0;
  let prbOutOfRangeCount = 0;
  let prbSum = 0;
  let prbCount = 0;
  let shortDownIntervalsExcluded = 0;
  let totalDownIntervals = 0;
  let decommReadingsAfterCutoff = 0;

  const vendorPrbAudit = {
    ALPHA: { count: 0, min: Infinity, max: -Infinity, rawSum: 0, gt1Count: 0 },
    BRAVO: { count: 0, min: Infinity, max: -Infinity, rawSum: 0, gt1Count: 0 },
    CHARLIE: { count: 0, min: Infinity, max: -Infinity, rawSum: 0, gt1Count: 0 },
  };

  const siteOutages = new Map();
  const cellSummaries = [];

  // Hourly network trends (48 hours) and counter-reset event coordinates for UI charts
  const hourlyTrafficBytes = new Float64Array(48);
  const hourlyVendorPrbSum = {
    ALPHA: new Float64Array(48),
    BRAVO: new Float64Array(48),
    CHARLIE: new Float64Array(48),
  };
  const hourlyVendorPrbCount = {
    ALPHA: new Int32Array(48),
    BRAVO: new Int32Array(48),
    CHARLIE: new Int32Array(48),
  };
  const restartEvents = [];
  let cellIncidentCount = 0;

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
            restartEvents.push({
              cell_id: cell.cell_id,
              site_id: cell.site_id,
              vendor: cell.vendor,
              slot: s,
              tsUtc: formatUtcIso(FEED_START_MS + s * INTERVAL_MS),
              newBytesMB: Number((dl / 1_000_000).toFixed(2)),
            });
          }
          slotTrafficBytes[k] = vol;
          cellTrafficBytes += vol;
          totalTrafficBytes += vol;
          hourlyTrafficBytes[Math.floor(s / 12)] += vol;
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
            const hIdx = Math.floor(s / 12);
            if (hourlyVendorPrbSum[cell.vendor]) {
              hourlyVendorPrbSum[cell.vendor][hIdx] += pct;
              hourlyVendorPrbCount[cell.vendor][hIdx]++;
            }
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
        if (len >= minIncidentIntervals) {
          cellIncidentCount++;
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
          shortDownIntervalsExcluded += len;
        }
        downRunStart = -1;
      }
    }

    if (downRunStart !== -1) {
      const len = TOTAL_INTERVALS - downRunStart;
      if (len >= minIncidentIntervals) {
        cellIncidentCount++;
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
        shortDownIntervalsExcluded += len;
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

  const sleeping = detectSleepingCells({
    cells,
    masterIngestSeq,
    masterAvailSec,
    masterPrbRaw,
    masterRrcConn,
    masterCallAttempts,
    slotTrafficBytes,
  });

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
      } else if (masterAvailSec[k] > 0 && masterAvailSec[k] < 300) {
        chars[s] = '6';
      } else {
        chars[s] = '0';
      }
    }
    heatmapRows[c] = chars.join('');
    cellSummaries[c].isSleeping = sleepingSet.has(cell.cell_id);
  }

  const recomputeMs = performance.now() - t0;
  const totalDurationMs = streamDurationMs + recomputeMs;
  const rowsPerSec =
    totalDurationMs > 0 ? Math.round(streamRowsRead / (totalDurationMs / 1000)) : 0;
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
      minIncidentIntervals,
      answers: {
        A1_clean_readings: cleanReadings,
        A2_total_traffic_gb: totalTrafficGB.toFixed(2),
        A3_unplanned_incidents: unplannedIncidents.length,
        A4_mean_prb_pct: meanPrbPct.toFixed(2),
        A5_sleeping_cells: sleeping.suspects.map((s) => s.cell_id).join(','),
        ...(lateIngest
          ? {
              A6_total_traffic_gb: totalTrafficGB.toFixed(2),
              A7_unplanned_incidents: unplannedIncidents.length,
            }
          : {}),
      },
      lateIngest,
      counts: {
        rawRowsRead: meta.rawRowsRead,
        cleanReadings,
        duplicatesRemoved: meta.rawRowsRead - cleanReadings,
        workerLocalDupes: meta.workerLocalDupes,
        crossWorkerDupes: meta.crossWorkerDupes,
        unknownCellRows: meta.unknownCellRows,
        outOfWindowRows: meta.outOfWindowRows,
        malformedRows: meta.malformedRows,
        totalCells: cellCount,
        totalIntervals: TOTAL_INTERVALS,
        missingIntervals: cellCount * TOTAL_INTERVALS - cleanReadings,
        totalIncidents: incidents.length,
        cellIncidents: cellIncidentCount,
        unplannedIncidents: unplannedIncidents.length,
        plannedIncidents: plannedIncidents.length,
        shortDownIntervalsExcluded,
        totalDownIntervals,
        counterRestarts: restartCount,
        emptyDlBytesCount,
        emptyPrbCount,
        prbOutOfRangeCount,
        decommReadingsAfterCutoff,
        maxOutOfOrderMinutes: Number((meta.maxOutOfOrderMs / 60_000).toFixed(1)),
      },
      maintenanceWindows,
      vendorPrbAudit: vendorAuditFormatted,
      trends: {
        hourlyTraffic: Array.from({ length: 48 }, (_, h) => ({
          hourIndex: h,
          tsUtc: formatUtcIso(FEED_START_MS + h * 12 * INTERVAL_MS),
          trafficGB: Number((hourlyTrafficBytes[h] / GB_DIVISOR).toFixed(2)),
          ALPHA:
            hourlyVendorPrbCount.ALPHA[h] > 0
              ? Number((hourlyVendorPrbSum.ALPHA[h] / hourlyVendorPrbCount.ALPHA[h]).toFixed(2))
              : null,
          BRAVO:
            hourlyVendorPrbCount.BRAVO[h] > 0
              ? Number((hourlyVendorPrbSum.BRAVO[h] / hourlyVendorPrbCount.BRAVO[h]).toFixed(2))
              : null,
          CHARLIE:
            hourlyVendorPrbCount.CHARLIE[h] > 0
              ? Number((hourlyVendorPrbSum.CHARLIE[h] / hourlyVendorPrbCount.CHARLIE[h]).toFixed(2))
              : null,
        })),
        restartEvents,
      },
      performance: {
        workers: workerCount,
        durationMs: Number(totalDurationMs.toFixed(1)),
        recomputeMs: Number(recomputeMs.toFixed(1)),
        rowsPerSec,
        rssMB: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      },
    },
    incidents,
    cells: cellSummaries,
    heatmapRows,
    sleeping,
    _rawStore: {
      ...store,
      cellIndexById,
      cells,
      maintenanceWindows,
      maintenanceBySite,
      slotTrafficBytes,
    },
  };
}

/**
 * Save deduplicated binary store snapshot so late feeds don't need to re-read kpi_5min.csv.
 */
export function saveStoreSnapshot(store, cachePath = BASELINE_CACHE_PATH) {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const headerBuf = Buffer.from(
    JSON.stringify({ cellCount: store.cellCount, slotCount: store.slotCount, meta: store.meta }),
    'utf8'
  );
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32LE(headerBuf.length, 0);

  const chunks = [
    lenBuf,
    headerBuf,
    Buffer.from(store.masterIngestSeq.buffer, store.masterIngestSeq.byteOffset, store.masterIngestSeq.byteLength),
    Buffer.from(store.masterDlBytes.buffer, store.masterDlBytes.byteOffset, store.masterDlBytes.byteLength),
    Buffer.from(store.masterPrbRaw.buffer, store.masterPrbRaw.byteOffset, store.masterPrbRaw.byteLength),
    Buffer.from(store.masterRrcConn.buffer, store.masterRrcConn.byteOffset, store.masterRrcConn.byteLength),
    Buffer.from(store.masterDropCalls.buffer, store.masterDropCalls.byteOffset, store.masterDropCalls.byteLength),
    Buffer.from(store.masterCallAttempts.buffer, store.masterCallAttempts.byteOffset, store.masterCallAttempts.byteLength),
    Buffer.from(store.masterAvailSec.buffer, store.masterAvailSec.byteOffset, store.masterAvailSec.byteLength),
  ];

  fs.writeFileSync(cachePath, Buffer.concat(chunks));
}

export function loadStoreSnapshot(cachePath = BASELINE_CACHE_PATH) {
  if (!fs.existsSync(cachePath)) return null;
  try {
    const buf = fs.readFileSync(cachePath);
    if (buf.length < 8) return null;
    const headerLen = buf.readUInt32LE(0);
    const header = JSON.parse(buf.subarray(4, 4 + headerLen).toString('utf8'));
    const { cellCount, slotCount, meta } = header;

    let offset = 4 + headerLen;
    const readTyped = (TypedArr) => {
      const byteLen = slotCount * TypedArr.BYTES_PER_ELEMENT;
      if (offset + byteLen > buf.length) {
        throw new Error('Truncated snapshot cache');
      }
      const out = new TypedArr(slotCount);
      Buffer.from(out.buffer).set(buf.subarray(offset, offset + byteLen));
      offset += byteLen;
      return out;
    };

    return {
      cellCount,
      slotCount,
      masterIngestSeq: readTyped(Float64Array),
      masterDlBytes: readTyped(Float64Array),
      masterPrbRaw: readTyped(Float64Array),
      masterRrcConn: readTyped(Int32Array),
      masterDropCalls: readTyped(Int32Array),
      masterCallAttempts: readTyped(Int32Array),
      masterAvailSec: readTyped(Int16Array),
      meta,
    };
  } catch {
    return null;
  }
}

/**
 * Full pipeline run on kpi_5min.csv (also writes baseline snapshot cache).
 */
export async function runPipeline({
  workerCount = DEFAULT_WORKERS,
  kpiPath = KPI_CSV_PATH,
  cellsPath = CELLS_CSV_PATH,
  maintenancePath = MAINTENANCE_CSV_PATH,
  minIncidentIntervals = MIN_INCIDENT_INTERVALS,
  saveSnapshot = true,
} = {}) {
  const { cells, cellIndexById } = loadCells(cellsPath);
  const { windows: maintenanceWindows, bySite: maintenanceBySite } =
    loadMaintenanceWindows(maintenancePath);

  const store = createEmptyStore(cells.length);
  const streamRes = await streamCsvIntoStore({
    csvPath: kpiPath,
    cellIndexById,
    store,
    workerCount,
    isLateFeed: false,
  });

  if (saveSnapshot) {
    saveStoreSnapshot(store, path.join(CACHE_DIR, 'baseline-store.bin'));
  }

  return recomputeFromStore({
    store,
    cells,
    cellIndexById,
    maintenanceWindows,
    maintenanceBySite,
    minIncidentIntervals,
    workerCount,
    streamDurationMs: streamRes.durationMs,
    streamRowsRead: streamRes.rowsRead,
  });
}

/**
 * Incremental change-request run: applies kpi_late.csv onto an existing store
 * (either live in memory or loaded from baseline snapshot) WITHOUT re-reading kpi_5min.csv.
 */
export async function applyLateFeed({
  store,
  cells,
  cellIndexById,
  maintenanceWindows,
  maintenanceBySite,
  lateKpiPath,
  workerCount = DEFAULT_WORKERS,
  minIncidentIntervals = MIN_INCIDENT_INTERVALS,
}) {
  const lateStats = await streamCsvIntoStore({
    csvPath: lateKpiPath,
    cellIndexById,
    store,
    workerCount,
    isLateFeed: true,
  });

  return recomputeFromStore({
    store,
    cells,
    cellIndexById,
    maintenanceWindows,
    maintenanceBySite,
    minIncidentIntervals,
    workerCount,
    streamDurationMs: lateStats.durationMs,
    streamRowsRead: lateStats.rowsRead,
    lateIngest: {
      applied: true,
      reReadFullFeed: false,
      file: path.basename(lateKpiPath),
      ...lateStats,
    },
  });
}
