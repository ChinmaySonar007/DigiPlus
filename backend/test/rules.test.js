import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  applyLateFeed,
  loadStoreSnapshot,
  runPipeline,
  saveStoreSnapshot,
} from '../src/pipeline.js';

function createSyntheticFixture(dir) {
  const cellsPath = path.join(dir, 'cells.csv');
  const maintPath = path.join(dir, 'maintenance.csv');
  const kpiPath = path.join(dir, 'kpi_5min.csv');
  const latePath = path.join(dir, 'kpi_late.csv');

  fs.writeFileSync(
    cellsPath,
    [
      'cell_id,site_id,cluster,vendor,band_mhz,status,decommissioned_at',
      'MH1000-1,MH1000,CL-01,ALPHA,700,active,',
      'MH1000-2,MH1000,CL-01,BRAVO,1800,active,',
      'MH2000-1,MH2000,CL-02,CHARLIE,2300,active,',
    ].join('\n')
  );

  // Window for MH1000: 2026-12-07 05:30–06:00 IST == 2026-12-07 00:00–00:30 UTC (slots 0..5)
  fs.writeFileSync(
    maintPath,
    [
      'ticket,site_id,activity,start_ist,end_ist',
      'CHG-100,MH1000,Power audit,2026-12-07 05:30,2026-12-07 06:00',
    ].join('\n')
  );

  // 10 raw rows testing R1..R7
  const rows = [
    'ingest_seq,ts,cell_id,dl_bytes_total,prb_util,rrc_conn,drop_calls,call_attempts,avail_sec',
    // R1 duplicate on MH1000-1 @ 00:00Z: seq 20 wins over seq 10
    '10,2026-12-07T00:00:00Z,MH1000-1,999999999,99.0,99,0,99,0',
    '20,2026-12-07T00:00:00Z,MH1000-1,1000000000,20.0,5,0,10,0', // slot 0: first reading => vol=0, down
    '21,2026-12-07T00:05:00Z,MH1000-1,1000000000,20.0,0,0,0,0',  // slot 1: vol=0, down (2 slots)
    '22,2026-12-07T00:10:00Z,MH1000-1,1500000000,30.0,6,0,12,300', // slot 2: +0.5 GB
    // Restart on MH1000-1 @ 00:15Z (slot 3): lower counter => vol = 400_000_000 (0.4 GB)
    '23,2026-12-07T00:15:00Z,MH1000-1,400000000,,4,0,8,300', // empty PRB excluded from R7

    // MH1000-2 (BRAVO, percentage 0-100): overlaps MH1000-1 at slot 1
    '24,2026-12-07T00:05:00Z,MH1000-2,200000000,40.0,0,0,0,0', // slot 1: first => vol=0, down
    '25,2026-12-07T00:10:00Z,MH1000-2,200000000,40.0,0,0,0,0', // slot 2: vol=0, down (2 slots)

    // MH2000-1 (CHARLIE, ratio 0-1): 2 consecutive down slots (unplanned) + 1.0 GB traffic
    '26,2026-12-07T01:00:00Z,MH2000-1,1000000000,0.50,10,0,20,300', // slot 12: first => vol=0, PRB=50%
    '27,2026-12-07T01:05:00Z,MH2000-1,2000000000,0.60,0,0,0,0',    // slot 13: +1.0 GB, PRB=60%, down
    '28,2026-12-07T01:10:00Z,MH2000-1,2000000000,0.00,0,0,0,0',    // slot 14: +0.0 GB, PRB=0%, down
  ];
  fs.writeFileSync(kpiPath, rows.join('\n'));

  // Late feed: adds slot 15 down on MH2000-1 (making 3 consecutive down slots) + 1.0 GB traffic
  const lateRows = [
    'ingest_seq,ts,cell_id,dl_bytes_total,prb_util,rrc_conn,drop_calls,call_attempts,avail_sec',
    '100,2026-12-07T01:15:00Z,MH2000-1,3000000000,0.40,0,0,0,0', // gap fill: +1.0 GB, 3rd down slot
    '5,2026-12-07T00:10:00Z,MH1000-1,9999999999,99.0,1,0,1,300', // older seq (5 < 22) => ignored
  ];
  fs.writeFileSync(latePath, lateRows.join('\n'));

  return { cellsPath, maintPath, kpiPath, latePath };
}

test('pipeline enforces R1–R7, snapshot round-trip, and incremental 3-slot late feed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noc-rules-'));
  try {
    const { cellsPath, maintPath, kpiPath, latePath } = createSyntheticFixture(dir);

    const baseline = await runPipeline({
      workerCount: 2,
      kpiPath,
      cellsPath,
      maintenancePath: maintPath,
      minIncidentIntervals: 2,
      saveSnapshot: false,
    });

    // R1: 10 raw rows -> 9 clean readings (seq 20 beat seq 10)
    assert.equal(baseline.summary.answers.A1_clean_readings, 9);
    assert.equal(baseline.summary.counts.duplicatesRemoved, 1);

    // R3: MH1000-1 (0.5 + 0.4 GB = 0.9 GB) + MH2000-1 (1.0 GB) = 1.90 GB
    assert.equal(baseline.summary.answers.A2_total_traffic_gb, '1.90');
    assert.equal(baseline.summary.counts.counterRestarts, 1);

    // R5 & R6: MH1000-1 [0,1] + MH1000-2 [1,2] merge into 1 planned incident; MH2000-1 [13,14] is 1 unplanned
    assert.equal(baseline.summary.counts.plannedIncidents, 1);
    assert.equal(baseline.summary.answers.A3_unplanned_incidents, 1);

    // R7: [20, 20, 30, 40, 40, 50, 60, 0] => 260 / 8 = 32.50% (empty PRB excluded)
    assert.equal(baseline.summary.answers.A4_mean_prb_pct, '32.50');
    assert.equal(baseline.summary.counts.emptyPrbCount, 1);

    // Snapshot save/load round-trip
    const snapPath = path.join(dir, 'snap.bin');
    saveStoreSnapshot(baseline._rawStore, snapPath);
    const loadedStore = loadStoreSnapshot(snapPath);
    assert.ok(loadedStore);
    assert.equal(loadedStore.slotCount, baseline._rawStore.slotCount);

    // Incremental late feed + 3-slot rule without re-reading kpi_5min.csv
    const post = await applyLateFeed({
      store: {
        ...loadedStore,
        cells: baseline._rawStore.cells,
        cellIndexById: baseline._rawStore.cellIndexById,
        maintenanceWindows: baseline._rawStore.maintenanceWindows,
        maintenanceBySite: baseline._rawStore.maintenanceBySite,
      },
      cells: baseline._rawStore.cells,
      cellIndexById: baseline._rawStore.cellIndexById,
      maintenanceWindows: baseline._rawStore.maintenanceWindows,
      maintenanceBySite: baseline._rawStore.maintenanceBySite,
      lateKpiPath: latePath,
      workerCount: 2,
      minIncidentIntervals: 3,
    });

    assert.equal(post.summary.lateIngest.reReadFullFeed, false);
    assert.equal(post.summary.lateIngest.gapsFilled, 1);
    assert.equal(post.summary.lateIngest.ignoredOlderSeq, 1);
    assert.equal(post.summary.answers.A6_total_traffic_gb, '2.90');
    // Under 3-slot rule: MH1000-1 & MH1000-2 (2 slots each) drop out; MH2000-1 (3 slots) remains unplanned
    assert.equal(post.summary.counts.plannedIncidents, 0);
    assert.equal(post.summary.answers.A7_unplanned_incidents, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
