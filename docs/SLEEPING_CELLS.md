# Sleeping-Cell Detection (`backend/src/sleeping.js`)

A **sleeping cell** reports itself as switched on and available (`avail_sec > 0`), yet serves **zero users and zero traffic** during hours when it is normally busy.

---

## 1. Detection Algorithm

Implemented in `detectSleepingCells()` in [backend/src/sleeping.js](../backend/src/sleeping.js):

1. **Scope & Decommission Guard:**
   - Scans only **Day 2** (`slot >= 288`, `2026-12-08T00:00:00Z` onward).
   - For any `decommissioned` cell, caps `maxSlot` strictly before `decommissioned_at`.
2. **Available-Idle Streak Extraction:**
   - Finds contiguous Day-2 runs where:
     ```js
     hasReading && avail > 0 && traffic === 0 && rrc === 0
     ```
   - Keeps sustained streaks of length `>= 12` intervals (`>= 60 minutes`).
   - Outages (`avail_sec === 0`) and missing rows are automatically excluded.
3. **Same-Time-of-Day Day-1 Baseline Comparison:**
   - For each candidate Day-2 window `[startSlot, endSlot]`, inspects the **exact matching time-of-day window on Day 1**: `[startSlot - 288, endSlot - 288]`.
   - Requires the cell to have been genuinely busy at that hour on Day 1:
     - `day1ActiveCount >= 6` (active traffic/users in ≥6 intervals)
     - `day1MeanRrc >= 5` (average ≥5 connected users per interval)
     - `day1TrafficMB / day1Count >= 5` (average ≥5 MB per 5-minute interval)

---

## 2. Why Per-Interval Rate Matters (False-Positive Prevention)

Many healthy cells are naturally quiet at night (`00:00–05:00 IST`). Summing traffic over a long nighttime window can look non-zero even when the per-interval rate is near zero (`e.g., 24.47 MB / 46 slots = 0.53 MB/slot`, `meanRRC = 0.13` on `MH8315-2`). Requiring **per-interval** Day-1 activity (`day1MeanRrc >= 5` and `>= 5 MB/slot`) creates a >275× separation between planted sleeping cells and normal quiet-at-night cells:

| Classification | Cell ID | Vendor / Band | Day-2 Window (UTC) | Duration | Day-1 Mean RRC | Day-1 Traffic | Day-2 Traffic | Score |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **SUSPECT** | `MH1416-1` | BRAVO · 700 MHz | `09:05 → 13:30Z` | `265m` | `63.77` | `30,468.95 MB` | `0 MB` | `33,848.72` |
| **SUSPECT** | `MH9004-1` | BRAVO · 700 MHz | `04:50 → 08:05Z` | `195m` | `58.31` | `21,543.59 MB` | `0 MB` | `23,817.59` |
| **SUSPECT** | `MH7748-2` | CHARLIE · 1800 MHz | `10:55 → 14:15Z` | `200m` | `40.10` | `11,298.85 MB` | `0 MB` | `12,902.85` |
| **SUSPECT** | `MH1921-3` | CHARLIE · 2300 MHz | `10:55 → 13:40Z` | `165m` | `30.61` | `7,548.54 MB` | `0 MB` | `8,558.54` |
| Normal quiet | `MH4155-1` | ALPHA · 700 MHz | `18:50 → 19:30Z` | `40m` | `0.75` | `24.70 MB` | `0 MB` | `30.70` |
| Normal quiet | `MH8315-2` | ALPHA · 1800 MHz | `19:50 → 23:40Z` | `230m` | `0.13` | `24.47 MB` | `0 MB` | `30.47` |

**Answer A5:** `MH1416-1,MH1921-3,MH7748-2,MH9004-1`

---

## 3. Console Evidence

In the React UI (**Sleeping Cells** tab and **Alert Feed**), each suspect card shows:
- Exact Day-2 sleep window in both UTC and IST
- Side-by-side Day 1 vs. Day 2 metrics (`Traffic MB`, `Mean RRC`, `Mean PRB %`, `Call Attempts`, `avail_sec`)
- 24-hour SVG bar chart comparing Day 1 vs. Day 2 hourly traffic
- Toggleable **Normal Quiet-at-Night Cells Excluded** table showing why `MH8315-2`, `MH4155-1`, etc. were not flagged.
