import fs from 'node:fs';
import { IST_OFFSET_MS } from './config.js';

/**
 * Parse an ISO UTC timestamp "YYYY-MM-DDTHH:MM:SSZ" into epoch milliseconds.
 * Returns NaN if malformed.
 */
export function parseUtcIsoMs(str) {
  if (!str || str.length < 20) return NaN;
  // Fast ASCII parse avoids slow Date.parse() per row
  const y = Number(str.slice(0, 4));
  const m = Number(str.slice(5, 7));
  const d = Number(str.slice(8, 10));
  const hh = Number(str.slice(11, 13));
  const mm = Number(str.slice(14, 16));
  const ss = Number(str.slice(17, 19));
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    !Number.isInteger(hh) ||
    !Number.isInteger(mm) ||
    !Number.isInteger(ss)
  ) {
    return NaN;
  }
  return Date.UTC(y, m - 1, d, hh, mm, ss);
}

/**
 * Parse an IST timestamp "YYYY-MM-DD HH:MM" (UTC+05:30) into UTC epoch ms.
 */
export function parseIstToUtcMs(str) {
  const trimmed = str.trim();
  const [datePart, timePart] = trimmed.split(' ');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, 0) - IST_OFFSET_MS;
}

export function formatUtcIso(ms) {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

export function formatIst(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} IST`;
}

/**
 * Load cells.csv into an ordered array and lookup map.
 */
export function loadCells(cellsCsvPath) {
  const raw = fs.readFileSync(cellsCsvPath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const cells = [];
  const cellIndexById = new Map();

  for (let i = 1; i < lines.length; i++) {
    const [cellId, siteId, cluster, vendor, bandStr, status, decommStr] = lines[i].split(',');
    const decommissionedAtMs = decommStr ? parseUtcIsoMs(decommStr.trim()) : null;
    const cell = {
      index: cells.length,
      cell_id: cellId.trim(),
      site_id: siteId.trim(),
      cluster: cluster.trim(),
      vendor: vendor.trim(),
      band_mhz: Number(bandStr),
      status: status.trim(),
      decommissioned_at: decommStr ? decommStr.trim() : null,
      decommissioned_at_ms: Number.isFinite(decommissionedAtMs) ? decommissionedAtMs : null,
    };
    cellIndexById.set(cell.cell_id, cell.index);
    cells.push(cell);
  }

  return { cells, cellIndexById };
}

/**
 * Load maintenance.csv and convert IST windows to UTC epoch ms.
 */
export function loadMaintenanceWindows(maintenanceCsvPath) {
  const raw = fs.readFileSync(maintenanceCsvPath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const windows = [];
  const bySite = new Map();

  for (let i = 1; i < lines.length; i++) {
    const [ticket, siteId, activity, startIst, endIst] = lines[i].split(',');
    const startUtcMs = parseIstToUtcMs(startIst);
    const endUtcMs = parseIstToUtcMs(endIst);
    const win = {
      ticket: ticket.trim(),
      site_id: siteId.trim(),
      activity: activity.trim(),
      start_ist: startIst.trim(),
      end_ist: endIst.trim(),
      start_utc: formatUtcIso(startUtcMs),
      end_utc: formatUtcIso(endUtcMs),
      start_utc_ms: startUtcMs,
      end_utc_ms: endUtcMs,
    };
    windows.push(win);
    if (!bySite.has(win.site_id)) bySite.set(win.site_id, []);
    bySite.get(win.site_id).push(win);
  }

  return { windows, bySite };
}
