import { runPipeline } from './pipeline.js';

const args = process.argv.slice(2);
const compareMode = args.includes('--compare');
const workerArgIdx = args.indexOf('--workers');
const requestedWorkers =
  workerArgIdx >= 0 && args[workerArgIdx + 1] ? Number(args[workerArgIdx + 1]) : 4;

async function main() {
  if (compareMode) {
    console.log('Running streaming benchmark with 1 worker...');
    const r1 = await runPipeline({ workerCount: 1 });
    console.log('Running streaming benchmark with 4 workers...');
    const r4 = await runPipeline({ workerCount: 4 });

    console.log('\n=== THROUGHPUT BENCHMARK ===');
    console.log(
      `1 worker : ${r1.summary.performance.rowsPerSec.toLocaleString()} rows/sec (${r1.summary.performance.durationMs} ms, RSS ${r1.summary.performance.rssMB} MB)`
    );
    console.log(
      `4 workers: ${r4.summary.performance.rowsPerSec.toLocaleString()} rows/sec (${r4.summary.performance.durationMs} ms, RSS ${r4.summary.performance.rssMB} MB)`
    );
    const speedup = (r4.summary.performance.rowsPerSec / r1.summary.performance.rowsPerSec).toFixed(2);
    console.log(`Speedup  : ${speedup}x`);
    printReport(r4);
  } else {
    const res = await runPipeline({ workerCount: requestedWorkers });
    printReport(res);
  }
}

function printReport(res) {
  const { summary, incidents, sleeping } = res;
  console.log('\n=== ANSWERS (A1 - A5) ===');
  console.log(`A1 Clean readings     : ${summary.answers.A1_clean_readings}`);
  console.log(`A2 Total traffic (GB) : ${summary.answers.A2_total_traffic_gb}`);
  console.log(`A3 Unplanned incidents: ${summary.answers.A3_unplanned_incidents}`);
  console.log(`A4 Mean PRB (%)       : ${summary.answers.A4_mean_prb_pct}`);
  console.log(`A5 Sleeping cells     : ${summary.answers.A5_sleeping_cells || '(none)'}`);

  console.log('\n=== PIPELINE DIAGNOSTICS ===');
  console.log(JSON.stringify(summary.counts, null, 2));

  console.log('\n=== VENDOR PRB AUDIT (DICT CHECK) ===');
  console.table(summary.vendorPrbAudit);

  console.log('\n=== INCIDENTS SUMMARY ===');
  for (const inc of incidents) {
    console.log(
      `${inc.id} | ${inc.classification.toUpperCase().padEnd(9)} | ${inc.site_id} | ${inc.startUtc} -> ${inc.endUtc} (${inc.durationMinutes}m) | cells: ${inc.cells.join(', ')}${inc.maintenanceTicket ? ` | ticket: ${inc.maintenanceTicket}` : ''}`
    );
  }

  console.log('\n=== SLEEPING CELL SUSPECTS & TOP CANDIDATES ===');
  for (const c of sleeping.topCandidates.slice(0, 10)) {
    console.log(
      `${c.isSleeping ? '[SUSPECT]' : '[normal ]'} ${c.cell_id} (${c.vendor}, ${c.band_mhz}MHz) | ${c.startUtc}..${c.endUtc} (${c.durationMinutes}m) | D1 meanRRC=${c.day1MeanRrc} D1 traffic=${c.day1TrafficMB}MB | D2 traffic=${c.day2TrafficMB}MB D2 avail=${c.day2MeanAvailSec}s | score=${c.score}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
