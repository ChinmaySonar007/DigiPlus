import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  formatIst,
  formatUtcIso,
  loadCells,
  loadMaintenanceWindows,
  parseIstToUtcMs,
  parseUtcIsoMs,
} from '../src/loaders.js';

test('parseUtcIsoMs parses valid ISO UTC timestamps and rejects malformed input', () => {
  assert.equal(parseUtcIsoMs('2026-12-07T00:00:00Z'), Date.UTC(2026, 11, 7, 0, 0, 0));
  assert.equal(parseUtcIsoMs('2026-12-08T23:55:00Z'), Date.UTC(2026, 11, 8, 23, 55, 0));
  assert.ok(Number.isNaN(parseUtcIsoMs('')));
  assert.ok(Number.isNaN(parseUtcIsoMs('invalid')));
});

test('parseIstToUtcMs converts IST (UTC+05:30) to UTC across midnight', () => {
  // 2026-12-08 03:00 IST == 2026-12-07 21:30 UTC
  const utcMs = parseIstToUtcMs('2026-12-08 03:00');
  assert.equal(formatUtcIso(utcMs), '2026-12-07T21:30:00Z');
  assert.equal(formatIst(utcMs), '2026-12-08 03:00 IST');
});

test('loadCells and loadMaintenanceWindows parse CSV metadata accurately', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noc-loaders-'));
  try {
    const cellsPath = path.join(dir, 'cells.csv');
    const maintPath = path.join(dir, 'maintenance.csv');

    fs.writeFileSync(
      cellsPath,
      [
        'cell_id,site_id,cluster,vendor,band_mhz,status,decommissioned_at',
        'MH1000-1,MH1000,CL-01,ALPHA,700,active,',
        'MH1000-2,MH1000,CL-01,CHARLIE,1800,decommissioned,2026-12-08T06:55:00Z',
      ].join('\n')
    );

    fs.writeFileSync(
      maintPath,
      [
        'ticket,site_id,activity,start_ist,end_ist',
        'CHG-001,MH1000,Antenna swap,2026-12-08 03:00,2026-12-08 05:00',
      ].join('\n')
    );

    const { cells, cellIndexById } = loadCells(cellsPath);
    assert.equal(cells.length, 2);
    assert.equal(cellIndexById.get('MH1000-2'), 1);
    assert.equal(cells[0].decommissioned_at_ms, null);
    assert.equal(cells[1].status, 'decommissioned');
    assert.equal(cells[1].decommissioned_at_ms, Date.UTC(2026, 11, 8, 6, 55, 0));

    const { windows, bySite } = loadMaintenanceWindows(maintPath);
    assert.equal(windows.length, 1);
    assert.equal(windows[0].start_utc, '2026-12-07T21:30:00Z');
    assert.equal(windows[0].end_utc, '2026-12-07T23:30:00Z');
    assert.equal(bySite.get('MH1000').length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
