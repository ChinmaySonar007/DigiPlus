import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY2_START_SLOT, FEED_START_MS, INTERVAL_MS, TOTAL_INTERVALS } from '../src/config.js';
import { createEmptyStore } from '../src/pipeline.js';
import { detectSleepingCells } from '../src/sleeping.js';

test('detectSleepingCells flags Day-2 busy-hour silence and ignores quiet-night and decommissioned cells', () => {
  const cells = [
    {
      index: 0,
      cell_id: 'MH1001-1',
      site_id: 'MH1001',
      cluster: 'CL-01',
      vendor: 'ALPHA',
      band_mhz: 700,
      status: 'active',
      decommissioned_at: null,
      decommissioned_at_ms: null,
    },
    {
      index: 1,
      cell_id: 'MH1002-1',
      site_id: 'MH1002',
      cluster: 'CL-01',
      vendor: 'ALPHA',
      band_mhz: 700,
      status: 'active',
      decommissioned_at: null,
      decommissioned_at_ms: null,
    },
    {
      index: 2,
      cell_id: 'MH1003-1',
      site_id: 'MH1003',
      cluster: 'CL-01',
      vendor: 'ALPHA',
      band_mhz: 700,
      status: 'decommissioned',
      decommissioned_at: '2026-12-08T01:00:00Z',
      decommissioned_at_ms: FEED_START_MS + (DAY2_START_SLOT + 12) * INTERVAL_MS,
    },
  ];

  const store = createEmptyStore(cells.length);
  const slotTrafficBytes = new Float64Array(store.slotCount);

  // Cell 0 (sleeping suspect): Day 1 slots 100..120 busy (200 MB/slot, 40 RRC), Day 2 slots 388..408 available & silent
  for (let s = 100; s <= 120; s++) {
    const k1 = 0 * TOTAL_INTERVALS + s;
    store.masterIngestSeq[k1] = s;
    store.masterAvailSec[k1] = 300;
    store.masterRrcConn[k1] = 40;
    store.masterCallAttempts[k1] = 80;
    store.masterPrbRaw[k1] = 55;
    slotTrafficBytes[k1] = 200_000_000;

    const k2 = 0 * TOTAL_INTERVALS + (s + DAY2_START_SLOT);
    store.masterIngestSeq[k2] = s + 1000;
    store.masterAvailSec[k2] = 300;
    store.masterRrcConn[k2] = 0;
    store.masterCallAttempts[k2] = 0;
    store.masterPrbRaw[k2] = 2;
    slotTrafficBytes[k2] = 0;
  }

  // Cell 1 (normal quiet at night): Day 1 & Day 2 both have 0 traffic & 0 RRC
  for (let s = 200; s <= 220; s++) {
    const k1 = 1 * TOTAL_INTERVALS + s;
    store.masterIngestSeq[k1] = s;
    store.masterAvailSec[k1] = 300;
    store.masterRrcConn[k1] = 0;
    slotTrafficBytes[k1] = 0;

    const k2 = 1 * TOTAL_INTERVALS + (s + DAY2_START_SLOT);
    store.masterIngestSeq[k2] = s + 1000;
    store.masterAvailSec[k2] = 300;
    store.masterRrcConn[k2] = 0;
    slotTrafficBytes[k2] = 0;
  }

  // Cell 2 (decommissioned): Day 1 busy, Day 2 silent AFTER decommissioned_at (must be ignored)
  for (let s = 12; s <= 30; s++) {
    const k1 = 2 * TOTAL_INTERVALS + s;
    store.masterIngestSeq[k1] = s;
    store.masterAvailSec[k1] = 300;
    store.masterRrcConn[k1] = 30;
    slotTrafficBytes[k1] = 150_000_000;

    const k2 = 2 * TOTAL_INTERVALS + (s + DAY2_START_SLOT);
    store.masterIngestSeq[k2] = s + 1000;
    store.masterAvailSec[k2] = 300;
    store.masterRrcConn[k2] = 0;
    slotTrafficBytes[k2] = 0;
  }

  const res = detectSleepingCells({
    cells,
    masterIngestSeq: store.masterIngestSeq,
    masterAvailSec: store.masterAvailSec,
    masterPrbRaw: store.masterPrbRaw,
    masterRrcConn: store.masterRrcConn,
    masterCallAttempts: store.masterCallAttempts,
    slotTrafficBytes,
  });

  assert.deepEqual(
    res.suspects.map((s) => s.cell_id),
    ['MH1001-1']
  );
  assert.equal(res.suspects[0].intervals, 21);
  assert.equal(res.suspects[0].day1MeanRrc, 40);
});
