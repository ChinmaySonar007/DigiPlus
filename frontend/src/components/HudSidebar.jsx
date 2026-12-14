import React from 'react';

const VENDOR_COLORS = {
  ALPHA: '#2dd4bf',
  BRAVO: '#f97316',
  CHARLIE: '#a855f7',
};

export default function HudSidebar({
  summary,
  incidentsData,
  sleepingData,
  benchmark,
  benchmarkLoading,
  onRunBenchmark,
  onSelectCell,
  onOpenTab,
}) {
  const suspects = sleepingData?.suspects || [];
  const unplanned = (incidentsData?.incidents || []).filter((i) => !i.planned);
  const vendorAudit = summary?.vendorPrbAudit || {};
  const perf = summary?.performance;
  const maxVendorCount = Math.max(
    1,
    ...Object.values(vendorAudit).map((v) => v.cleanPrbCount || 0)
  );

  return (
    <aside className="hud-sidebar">
      <div className="panel">
        <div className="side-header">
          <div className="side-title">
            <span className="status-dot" style={{ backgroundColor: '#f97316' }} />
            <span>Alert Feed</span>
          </div>
          <button
            type="button"
            className="link-btn"
            onClick={() => onOpenTab('incidents')}
          >
            All ({unplanned.length + suspects.length})
          </button>
        </div>

        <div className="alert-list">
          {suspects.map((s) => (
            <div
              key={s.cell_id}
              className="alert-item"
              onClick={() => onSelectCell(s.cell_id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && onSelectCell(s.cell_id)}
            >
              <div className="alert-top">
                <span className="alert-name">
                  <span className="status-dot" style={{ backgroundColor: '#a855f7' }} />
                  Sleeping Cell · {s.cell_id}
                </span>
                <span className="mono muted">{s.durationMinutes}m</span>
              </div>
              <div className="alert-desc">
                {s.vendor} {s.band_mhz}MHz · Day 1 RRC {s.day1MeanRrc} ({s.day1TrafficMB} MB) → Day 2 0 MB ({s.startUtc.slice(11, 16)}–{s.endUtc.slice(11, 16)}Z)
              </div>
            </div>
          ))}

          {unplanned.slice(0, 6).map((inc) => (
            <div
              key={inc.id}
              className="alert-item"
              onClick={() => onSelectCell(inc.cells[0])}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && onSelectCell(inc.cells[0])}
            >
              <div className="alert-top">
                <span className="alert-name">
                  <span className="status-dot" style={{ backgroundColor: '#ef4444' }} />
                  Unplanned · {inc.site_id}
                </span>
                <span className="mono muted">{inc.id}</span>
              </div>
              <div className="alert-desc">
                {inc.cells.join(', ')} · {inc.startUtc.slice(5, 16)}Z ({inc.durationMinutes}m)
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <div className="side-header">
          <div className="side-title">
            <span className="status-dot" style={{ backgroundColor: '#2dd4bf' }} />
            <span>Live Worker Pipeline</span>
          </div>
          {perf && <span className="mono muted">{perf.workers} workers</span>}
        </div>

        <div className="worker-bars">
          {Object.entries(vendorAudit).map(([vendor, info]) => {
            const pct = Math.round(((info.cleanPrbCount || 0) / maxVendorCount) * 100);
            const color = VENDOR_COLORS[vendor] || '#38bdf8';
            return (
              <div key={vendor} className="worker-row">
                <div className="worker-row-top">
                  <span className="mono">
                    <strong>{vendor}</strong>: raw [{info.rawMin}–{info.rawMax}] × {info.appliedMultiplier}
                  </span>
                  <span className="mono muted">{(info.cleanPrbCount || 0).toLocaleString()}</span>
                </div>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${pct}%`, backgroundColor: color }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="worker-footer">
          {perf && (
            <div className="mono muted">
              Throughput: {perf.rowsPerSec.toLocaleString()} rows/s ({perf.durationMs} ms · RSS {perf.rssMB} MB)
            </div>
          )}
          {benchmark && (
            <div className="bench-badge mono">
              1w: {benchmark.oneWorker.rowsPerSec.toLocaleString()} r/s · 4w: {benchmark.fourWorkers.rowsPerSec.toLocaleString()} r/s ({benchmark.speedup}×)
            </div>
          )}
          <button
            type="button"
            className="btn-secondary"
            onClick={onRunBenchmark}
            disabled={benchmarkLoading}
          >
            {benchmarkLoading ? 'Benchmarking 1w vs 4w...' : 'Run 1w vs 4w Benchmark'}
          </button>
        </div>
      </div>
    </aside>
  );
}
