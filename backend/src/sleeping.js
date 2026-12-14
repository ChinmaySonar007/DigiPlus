import {
  DAY2_START_SLOT,
  FEED_START_MS,
  INTERVAL_MS,
  TOTAL_INTERVALS,
  VENDOR_PRB_MULTIPLIER,
} from './config.js';
import { formatIst, formatUtcIso } from './loaders.js';

/**
 * Detect Day-2 sleeping cells by comparing Day-2 intervals where a cell is
 * available (avail_sec > 0) yet carries no traffic / no active users against
 * the cell's own Day-1 activity at the exact same time of day.
 *
 * Excludes:
 * - Decommissioned intervals (slot >= decommissioned_at)
 * - Outages (avail_sec == 0)
 * - Cells that were also quiet at that same time of day on Day 1
 */
export function detectSleepingCells({
  cells,
  masterIngestSeq,
  masterAvailSec,
  masterPrbRaw,
  masterRrcConn,
  masterCallAttempts,
  slotTrafficBytes,
}) {
  const candidates = [];

  for (let c = 0; c < cells.length; c++) {
    const cell = cells[c];
    const base = c * TOTAL_INTERVALS;
    const mult = VENDOR_PRB_MULTIPLIER[cell.vendor] ?? 1;

    // Determine effective Day-2 end slot before decommissioning (if any)
    let maxSlot = TOTAL_INTERVALS - 1;
    if (cell.status === 'decommissioned' && cell.decommissioned_at_ms !== null) {
      const decommSlot = Math.floor((cell.decommissioned_at_ms - FEED_START_MS) / INTERVAL_MS);
      maxSlot = Math.min(maxSlot, decommSlot - 1);
    }
    if (maxSlot < DAY2_START_SLOT) continue;

    // Find contiguous Day-2 streaks where cell is available (avail_sec > 0)
    // and carries zero traffic & zero RRC / call attempts.
    const streaks = [];
    let runStart = -1;

    for (let s = DAY2_START_SLOT; s <= maxSlot; s++) {
      const k = base + s;
      const hasReading = masterIngestSeq[k] >= 0;
      const avail = masterAvailSec[k];
      const traffic = slotTrafficBytes[k];
      const rrc = masterRrcConn[k];
      const attempts = masterCallAttempts[k];

      const isAvailableIdle =
        hasReading &&
        avail > 0 &&
        traffic === 0 &&
        rrc === 0;

      if (isAvailableIdle) {
        if (runStart === -1) runStart = s;
      } else if (runStart !== -1) {
        streaks.push({ startSlot: runStart, endSlot: s - 1 });
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      streaks.push({ startSlot: runStart, endSlot: maxSlot });
    }

    if (streaks.length === 0) continue;

    // Evaluate each streak against the exact same time-of-day window on Day 1 (s - 288)
    let bestWindow = null;

    for (const st of streaks) {
      const len = st.endSlot - st.startSlot + 1;
      if (len < 6) continue; // require at least 30 min sustained silence

      let day1Count = 0;
      let day1ActiveCount = 0;
      let day1TrafficBytes = 0;
      let day1RrcSum = 0;
      let day1AttemptsSum = 0;
      let day1PrbSum = 0;
      let day1PrbCount = 0;

      let day2TrafficBytes = 0;
      let day2AvailSum = 0;
      let day2AttemptsSum = 0;
      let day2PrbSum = 0;
      let day2PrbCount = 0;

      for (let s = st.startSlot; s <= st.endSlot; s++) {
        const k2 = base + s;
        const k1 = base + (s - DAY2_START_SLOT);

        day2TrafficBytes += slotTrafficBytes[k2];
        day2AvailSum += masterAvailSec[k2];
        day2AttemptsSum += masterCallAttempts[k2];
        if (Number.isFinite(masterPrbRaw[k2])) {
          day2PrbSum += masterPrbRaw[k2] * mult;
          day2PrbCount++;
        }

        if (masterIngestSeq[k1] >= 0) {
          day1Count++;
          const t1 = slotTrafficBytes[k1];
          const r1 = masterRrcConn[k1];
          const a1 = masterCallAttempts[k1];
          day1TrafficBytes += t1;
          day1RrcSum += r1;
          day1AttemptsSum += a1;
          if (t1 > 0 || r1 > 0 || a1 > 0) day1ActiveCount++;
          if (Number.isFinite(masterPrbRaw[k1])) {
            day1PrbSum += masterPrbRaw[k1] * mult;
            day1PrbCount++;
          }
        }
      }

      if (day1Count === 0) continue;

      const day1MeanRrc = day1RrcSum / day1Count;
      const day1MeanAttempts = day1AttemptsSum / day1Count;
      const day1TrafficMB = day1TrafficBytes / 1_000_000;
      const day1MeanPrb = day1PrbCount > 0 ? day1PrbSum / day1PrbCount : 0;
      const day2MeanPrb = day2PrbCount > 0 ? day2PrbSum / day2PrbCount : 0;
      const day2MeanAvail = day2AvailSum / len;

      // Score combines Day-1 baseline busyness and Day-2 silence duration
      const score = len * (day1MeanRrc + day1TrafficMB / Math.max(len, 1));

      if (!bestWindow || score > bestWindow.score) {
        bestWindow = {
          startSlot: st.startSlot,
          endSlot: st.endSlot,
          intervals: len,
          durationMinutes: len * 5,
          startUtc: formatUtcIso(FEED_START_MS + st.startSlot * INTERVAL_MS),
          endUtc: formatUtcIso(FEED_START_MS + (st.endSlot + 1) * INTERVAL_MS),
          startIst: formatIst(FEED_START_MS + st.startSlot * INTERVAL_MS),
          endIst: formatIst(FEED_START_MS + (st.endSlot + 1) * INTERVAL_MS),
          day1Count,
          day1ActiveCount,
          day1TrafficMB: Number(day1TrafficMB.toFixed(2)),
          day1MeanRrc: Number(day1MeanRrc.toFixed(2)),
          day1MeanAttempts: Number(day1MeanAttempts.toFixed(2)),
          day1MeanPrb: Number(day1MeanPrb.toFixed(2)),
          day2TrafficMB: Number((day2TrafficBytes / 1_000_000).toFixed(4)),
          day2MeanRrc: 0,
          day2MeanAttempts: Number((day2AttemptsSum / len).toFixed(2)),
          day2MeanPrb: Number(day2MeanPrb.toFixed(2)),
          day2MeanAvailSec: Number(day2MeanAvail.toFixed(1)),
          score: Number(score.toFixed(2)),
        };
      }
    }

    if (!bestWindow) continue;

    // Build 24-hour comparison profile (Day 1 vs Day 2) for console evidence
    const hourlyProfile = [];
    for (let h = 0; h < 24; h++) {
      const hStart = h * 12;
      let d1Bytes = 0;
      let d2Bytes = 0;
      let d1Rrc = 0;
      let d2Rrc = 0;
      let d1N = 0;
      let d2N = 0;
      for (let i = 0; i < 12; i++) {
        const s1 = hStart + i;
        const s2 = DAY2_START_SLOT + s1;
        if (masterIngestSeq[base + s1] >= 0) {
          d1Bytes += slotTrafficBytes[base + s1];
          d1Rrc += masterRrcConn[base + s1];
          d1N++;
        }
        if (masterIngestSeq[base + s2] >= 0) {
          d2Bytes += slotTrafficBytes[base + s2];
          d2Rrc += masterRrcConn[base + s2];
          d2N++;
        }
      }
      hourlyProfile.push({
        hourUtc: h,
        day1TrafficMB: Number((d1Bytes / 1_000_000).toFixed(2)),
        day2TrafficMB: Number((d2Bytes / 1_000_000).toFixed(2)),
        day1MeanRrc: d1N > 0 ? Number((d1Rrc / d1N).toFixed(2)) : 0,
        day2MeanRrc: d2N > 0 ? Number((d2Rrc / d2N).toFixed(2)) : 0,
      });
    }

    const day1MeanTrafficPerSlotMB =
      bestWindow.day1Count > 0 ? bestWindow.day1TrafficMB / bestWindow.day1Count : 0;

    const isSleeping =
      bestWindow.intervals >= 12 &&
      bestWindow.day1ActiveCount >= 6 &&
      bestWindow.day1MeanRrc >= 5 &&
      day1MeanTrafficPerSlotMB >= 5;

    candidates.push({
      cell_id: cell.cell_id,
      site_id: cell.site_id,
      cluster: cell.cluster,
      vendor: cell.vendor,
      band_mhz: cell.band_mhz,
      status: cell.status,
      isSleeping,
      ...bestWindow,
      hourlyProfile,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const suspects = candidates.filter((c) => c.isSleeping);
  suspects.sort((a, b) => a.cell_id.localeCompare(b.cell_id));

  return {
    suspects,
    topCandidates: candidates.slice(0, 15),
  };
}
