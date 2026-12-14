import { parentPort, workerData } from 'node:worker_threads';

const {
  cellCount,
  totalIntervals,
  feedStartMs,
  intervalMs,
  cellIndexEntries,
} = workerData;

const cellIndexById = new Map(cellIndexEntries);
const slotCount = cellCount * totalIntervals;

const ingestSeq = new Float64Array(slotCount);
ingestSeq.fill(-1);

const dlBytes = new Float64Array(slotCount);
dlBytes.fill(NaN);

const prbRaw = new Float64Array(slotCount);
prbRaw.fill(NaN);

const rrcConn = new Int32Array(slotCount);
const dropCalls = new Int32Array(slotCount);
const callAttempts = new Int32Array(slotCount);
const availSec = new Int16Array(slotCount);

let rowsProcessed = 0;
let unknownCellRows = 0;
let outOfWindowRows = 0;
let malformedRows = 0;
let localDuplicatesReplaced = 0;
let maxTsMsSeen = -1;
let maxOutOfOrderMs = 0;

function parseUtcIsoMsFast(str) {
  if (str.length < 20) return NaN;
  const c0 = str.charCodeAt(0) - 48;
  const c1 = str.charCodeAt(1) - 48;
  const c2 = str.charCodeAt(2) - 48;
  const c3 = str.charCodeAt(3) - 48;
  const m0 = str.charCodeAt(5) - 48;
  const m1 = str.charCodeAt(6) - 48;
  const d0 = str.charCodeAt(8) - 48;
  const d1 = str.charCodeAt(9) - 48;
  const h0 = str.charCodeAt(11) - 48;
  const h1 = str.charCodeAt(12) - 48;
  const n0 = str.charCodeAt(14) - 48;
  const n1 = str.charCodeAt(15) - 48;
  const s0 = str.charCodeAt(17) - 48;
  const s1 = str.charCodeAt(18) - 48;

  const y = c0 * 1000 + c1 * 100 + c2 * 10 + c3;
  const m = m0 * 10 + m1;
  const d = d0 * 10 + d1;
  const hh = h0 * 10 + h1;
  const mm = n0 * 10 + n1;
  const ss = s0 * 10 + s1;

  if (y < 2000 || m < 1 || m > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) {
    return NaN;
  }
  return Date.UTC(y, m - 1, d, hh, mm, ss);
}

function processLine(line) {
  if (!line || line.startsWith('ingest_seq,')) return;

  // CSV columns: ingest_seq,ts,cell_id,dl_bytes_total,prb_util,rrc_conn,drop_calls,call_attempts,avail_sec
  const p1 = line.indexOf(',');
  const p2 = line.indexOf(',', p1 + 1);
  const p3 = line.indexOf(',', p2 + 1);
  const p4 = line.indexOf(',', p3 + 1);
  const p5 = line.indexOf(',', p4 + 1);
  const p6 = line.indexOf(',', p5 + 1);
  const p7 = line.indexOf(',', p6 + 1);
  const p8 = line.indexOf(',', p7 + 1);

  if (p1 < 0 || p8 < 0) {
    malformedRows++;
    return;
  }

  const seq = Number(line.slice(0, p1));
  if (!Number.isFinite(seq) || seq < 0) {
    malformedRows++;
    return;
  }
  const tsStr = line.slice(p1 + 1, p2);
  const cellId = line.slice(p2 + 1, p3);
  const dlStr = line.slice(p3 + 1, p4);
  const prbStr = line.slice(p4 + 1, p5);
  const rrcStr = line.slice(p5 + 1, p6);
  const dropStr = line.slice(p6 + 1, p7);
  const attStr = line.slice(p7 + 1, p8);
  const availStr = line.slice(p8 + 1).trim();

  rowsProcessed++;

  const cellIdx = cellIndexById.get(cellId);
  if (cellIdx === undefined) {
    unknownCellRows++;
    return;
  }

  const tsMs = parseUtcIsoMsFast(tsStr);
  if (!Number.isFinite(tsMs)) {
    malformedRows++;
    return;
  }

  if (tsMs > maxTsMsSeen) {
    maxTsMsSeen = tsMs;
  } else {
    const lag = maxTsMsSeen - tsMs;
    if (lag > maxOutOfOrderMs) maxOutOfOrderMs = lag;
  }

  const slot = Math.floor((tsMs - feedStartMs) / intervalMs);
  if (slot < 0 || slot >= totalIntervals) {
    outOfWindowRows++;
    return;
  }

  const idx = cellIdx * totalIntervals + slot;
  const prevSeq = ingestSeq[idx];
  if (prevSeq >= 0) {
    localDuplicatesReplaced++;
    if (seq <= prevSeq) return;
  }

  ingestSeq[idx] = seq;
  dlBytes[idx] = dlStr === '' ? NaN : Number(dlStr);
  prbRaw[idx] = prbStr === '' ? NaN : Number(prbStr);
  rrcConn[idx] = rrcStr === '' ? 0 : Number(rrcStr);
  dropCalls[idx] = dropStr === '' ? 0 : Number(dropStr);
  callAttempts[idx] = attStr === '' ? 0 : Number(attStr);
  availSec[idx] = availStr === '' ? -1 : Number(availStr);
}

parentPort.on('message', (msg) => {
  if (msg.type === 'batch') {
    const lines = msg.lines;
    for (let i = 0; i < lines.length; i++) {
      processLine(lines[i]);
    }
    parentPort.postMessage({ type: 'ack', batchId: msg.batchId });
  } else if (msg.type === 'flush') {
    parentPort.postMessage(
      {
        type: 'result',
        stats: {
          rowsProcessed,
          unknownCellRows,
          outOfWindowRows,
          malformedRows,
          localDuplicatesReplaced,
          maxOutOfOrderMs,
        },
        ingestSeq: ingestSeq.buffer,
        dlBytes: dlBytes.buffer,
        prbRaw: prbRaw.buffer,
        rrcConn: rrcConn.buffer,
        dropCalls: dropCalls.buffer,
        callAttempts: callAttempts.buffer,
        availSec: availSec.buffer,
      },
      [
        ingestSeq.buffer,
        dlBytes.buffer,
        prbRaw.buffer,
        rrcConn.buffer,
        dropCalls.buffer,
        callAttempts.buffer,
        availSec.buffer,
      ]
    );
  }
});
