import React from 'react';

export default function SummaryCards({
  summary,
  benchmark,
  benchmarkLoading,
  onRunBenchmark,
  onSelectCell,
}) {
  if (!summary) return null;
  const { answers, counts, performance, vendorPrbAudit } = summary;
  const sleepingIds = answers.A5_sleeping_cells
    ? answers.A5_sleeping_cells.split(',').filter(Boolean)
    : [];

  return (
    <section className="summary-section">
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">A1 · Clean Readings</div>
          <div className="kpi-value mono">{answers.A1_clean_readings.toLocaleString()}</div>
          <div className="kpi-sub">
            {counts.rawRowsRead.toLocaleString()} raw · {counts.duplicatesRemoved.toLocaleString()} dupes dropped · {counts.missingIntervals.toLocaleString()} missing
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">A2 · Total Traffic (48h)</div>
          <div className="kpi-value mono">{answers.A2_total_traffic_gb} <span className="unit">GB</span></div>
          <div className="kpi-sub">
            {counts.counterRestarts} counter restarts · 1 GB = 10⁹ B
          </div>
        </div>

        <div className="kpi-card kpi-alert">
          <div className="kpi-label">A3 · Unplanned Incidents</div>
          <div className="kpi-value mono">{answers.A3_unplanned_incidents}</div>
          <div className="kpi-sub">
            {counts.plannedIncidents} planned · {counts.singleDownIntervalsExcluded} single-slot blips excluded
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">A4 · Mean PRB Util</div>
          <div className="kpi-value mono">{answers.A4_mean_prb_pct}<span className="unit">%</span></div>
          <div className="kpi-sub">
            {counts.emptyPrbCount.toLocaleString()} empty excluded · CHARLIE ×100
          </div>
        </div>

        <div className="kpi-card kpi-purple">
          <div className="kpi-label">A5 · Sleeping Cells (Day 2)</div>
          <div className="kpi-value mono">{sleepingIds.length}</div>
          <div className="kpi-chips">
            {sleepingIds.length === 0 ? (
              <span className="muted">None detected</span>
            ) : (
              sleepingIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="chip-btn"
                  onClick={() => onSelectCell(id)}
                  title="Inspect cell telemetry"
                >
                  {id}
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="diagnostics-bar">
        <div className="diag-block">
          <span className="diag-title">Vendor PRB Normalization (R7):</span>
          {Object.entries(vendorPrbAudit || {}).map(([vendor, info]) => (
            <span key={vendor} className="vendor-pill">
              <strong>{vendor}</strong>: raw [{info.rawMin}–{info.rawMax}] ×{info.appliedMultiplier}
            </span>
          ))}
        </div>

        <div className="diag-block">
          <span className="diag-title">Stream Engine:</span>
          <span className="mono">
            {performance.workers} workers · {performance.rowsPerSec.toLocaleString()} rows/s ({performance.durationMs} ms, RSS {performance.rssMB} MB)
          </span>
          {benchmark && (
            <span className="bench-badge mono">
              1w: {benchmark.oneWorker.rowsPerSec.toLocaleString()} r/s | 4w: {benchmark.fourWorkers.rowsPerSec.toLocaleString()} r/s ({benchmark.speedup}x)
            </span>
          )}
          <button
            type="button"
            className="btn-secondary"
            onClick={onRunBenchmark}
            disabled={benchmarkLoading}
          >
            {benchmarkLoading ? 'Benchmarking...' : 'Run 1w vs 4w Benchmark'}
          </button>
        </div>
      </div>
    </section>
  );
}
