import fs from 'node:fs';
import {
  BASELINE_CACHE_PATH,
  CELLS_CSV_PATH,
  LATE_KPI_CSV_PATH,
  MAINTENANCE_CSV_PATH,
  MIN_INCIDENT_INTERVALS,
} from './config.js';
import { loadCells, loadMaintenanceWindows } from './loaders.js';
import {
  applyLateFeed,
  loadStoreSnapshot,
  recomputeFromStore,
  runPipeline,
} from './pipeline.js';

const args = process.argv.slice(2);
const compareMode = args.includes('--compare');
const lateOnlyMode = args.includes('--late');
const workerArgIdx = args.indexOf('--workers');
const requestedWorkers =
  workerArgIdx >= 0 && args[workerArgIdx + 1] ? Number(args[workerArgIdx + 1]) : 4;

async function main() {
  let baselineRes;

  if (compareMode) {
    console.log('Running streaming benchmark with 1 worker...');
    const r1 = await runPipeline({
      workerCount: 1,
      minIncidentIntervals: 2,
      saveSnapshot: false,
    });
    console.log('Running streaming benchmark with 4 workers...');
    const r4 = await runPipeline({
      workerCount: 4,
      minIncidentIntervals: 2,
      saveSnapshot: true,
    });

    console.log('\n=== THROUGHPUT BENCHMARK ===');
    console.log(
      `1 worker : ${r1.summary.performance.rowsPerSec.toLocaleString()} rows/sec (${r1.summary.performance.durationMs} ms, RSS ${r1.summary.performance.rssMB} MB)`
    );
    console.log(
      `4 workers: ${r4.summary.performance.rowsPerSec.toLocaleString()} rows/sec (${r4.summary.performance.durationMs} ms, RSS ${r4.summary.performance.rssMB} MB)`
    );
    const speedup = (r4.summary.performance.rowsPerSec / r1.summary.performance.rowsPerSec).toFixed(2);
    console.log(`Speedup  : ${speedup}x`);
    baselineRes = r4;
  } else if (lateOnlyMode && fs.existsSync(BASELINE_CACHE_PATH)) {
    const cachedStore = loadStoreSnapshot(BASELINE_CACHE_PATH);
    const { cells, cellIndexById } = loadCells(CELLS_CSV_PATH);
    const { windows: maintenanceWindows, bySite: maintenanceBySite } =
      loadMaintenanceWindows(MAINTENANCE_CSV_PATH);
    console.log('Loaded baseline snapshot from .cache/baseline-store.bin (skipped re-reading kpi_5min.csv).');
    baselineRes = recomputeFromStore({
      store: cachedStore,
      cells,
      cellIndexById,
      maintenanceWindows,
      maintenanceBySite,
      minIncidentIntervals: 2,
      workerCount: requestedWorkers,
    });
  } else {
    baselineRes = await runPipeline({
      workerCount: requestedWorkers,
      minIncidentIntervals: 2,
      saveSnapshot: true,
    });
  }

  printBaselineReport(baselineRes);

  if (fs.existsSync(LATE_KPI_CSV_PATH)) {
    console.log('\n=== APPLYING CHANGE REQUEST (kpi_late.csv + 3-interval incident rule) ===');
    const store = baselineRes._rawStore;
    const postRes = await applyLateFeed({
      store,
      cells: store.cells,
      cellIndexById: store.cellIndexById,
      maintenanceWindows: store.maintenanceWindows,
      maintenanceBySite: store.maintenanceBySite,
      lateKpiPath: LATE_KPI_CSV_PATH,
      workerCount: requestedWorkers,
      minIncidentIntervals: MIN_INCIDENT_INTERVALS,
    });

    const { answers, lateIngest, counts } = postRes.summary;
    console.log(`Late feed streamed    : ${lateIngest.file} (${lateIngest.rowsRead} rows in ${lateIngest.durationMs} ms, reReadFullFeed=${lateIngest.reReadFullFeed})`);
    console.log(`Gaps filled / replaced: ${lateIngest.gapsFilled} gaps filled, ${lateIngest.readingsReplaced} readings replaced by higher ingest_seq, ${lateIngest.ignoredOlderSeq} older ignored`);
    console.log(`Min incident slots    : ${MIN_INCIDENT_INTERVALS} (${counts.shortDownIntervalsExcluded} down slots in 1–2 slot runs excluded)`);
    console.log('\n=== CHANGE REQUEST ANSWERS (A6 - A7) ===');
    console.log(`A6 Total traffic after change (GB)      : ${answers.A6_total_traffic_gb}`);
    console.log(`A7 Unplanned incidents after change     : ${answers.A7_unplanned_incidents}`);
    console.log(`Post-change clean readings / mean PRB % : ${counts.cleanReadings} / ${answers.A4_mean_prb_pct}% (${counts.counterRestarts} restarts, ${counts.plannedIncidents} planned)`);

    console.log('\n=== POST-CHANGE INCIDENTS SUMMARY ===');
    for (const inc of postRes.incidents) {
      console.log(
        `${inc.id} | ${inc.classification.toUpperCase().padEnd(9)} | ${inc.site_id} | ${inc.startUtc} -> ${inc.endUtc} (${inc.durationMinutes}m) | cells: ${inc.cells.join(', ')}${inc.maintenanceTicket ? ` | ticket: ${inc.maintenanceTicket}` : ''}`
      );
    }
  }
}

function printBaselineReport(res) {
  const { summary } = res;
  console.log('\n=== BASELINE ANSWERS (A1 - A5) ===');
  console.log(`A1 Clean readings     : ${summary.answers.A1_clean_readings}`);
  console.log(`A2 Total traffic (GB) : ${summary.answers.A2_total_traffic_gb}`);
  console.log(`A3 Unplanned incidents: ${summary.answers.A3_unplanned_incidents}`);
  console.log(`A4 Mean PRB (%)       : ${summary.answers.A4_mean_prb_pct}`);
  console.log(`A5 Sleeping cells     : ${summary.answers.A5_sleeping_cells || '(none)'}`);

  console.log('\n=== PIPELINE DIAGNOSTICS (BASELINE) ===');
  console.log(JSON.stringify(summary.counts, null, 2));

  console.log('\n=== VENDOR PRB AUDIT (DICT CHECK) ===');
  console.table(summary.vendorPrbAudit);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
