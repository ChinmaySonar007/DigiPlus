import React, { useState } from 'react';
import { formatUtcOrIst } from '../utils/time.js';

export default function PipelineView({
  summary,
  benchmark,
  benchmarkLoading,
  onRunBenchmark,
  tz = 'UTC',
  onSelectCell,
}) {
  const [hoverReset, setHoverReset] = useState(null);
  if (!summary) return <div className="card">Loading pipeline telemetry...</div>;

  const { counts, lateIngest, performance, trends } = summary;
  const resetEvents = trends?.restartEvents || [];

  const qualityBars = [
    { label: 'Duplicate rows', value: counts.duplicatesRemoved },
    { label: 'Missing intervals', value: counts.missingIntervals },
    { label: 'Empty PRB', value: counts.emptyPrbCount },
    { label: 'Down intervals', value: counts.totalDownIntervals },
    { label: 'Counter resets', value: counts.counterRestarts },
    { label: 'Unknown / malformed', value: counts.unknownCellRows + counts.malformedRows },
  ];
  const maxQ = Math.max(1, ...qualityBars.map((b) => b.value));

  const perfDisplay = benchmark?.fourWorkers || performance;
  const batchCount = Math.ceil(counts.rawRowsRead / 500);

  // Scatter plot scaling for counter resets
  const uniqueResetCells = Array.from(new Set(resetEvents.map((e) => e.cell_id)));
  const yCellMap = new Map(uniqueResetCells.map((id, idx) => [id, idx]));

  return (
    <div>
      <div className="page-intro">
        <h1>Pipeline &amp; performance</h1>
        <p>
          Row-by-row streaming ingest of the CSV feed through bounded micro-batches and Node worker_threads into typed arrays, then event-time analytics.
        </p>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Data flow</h2>
            <p className="card-sub">
              {benchmark
                ? `Measured 1 worker: ${benchmark.oneWorker.rowsPerSec.toLocaleString()} rows/s (${benchmark.oneWorker.durationMs} ms) · 4 workers: ${benchmark.fourWorkers.rowsPerSec.toLocaleString()} rows/s (${benchmark.fourWorkers.durationMs} ms, ${benchmark.speedup}× speedup)`
                : `Active engine: ${perfDisplay.workers} workers · ${perfDisplay.durationMs} ms · ${perfDisplay.rowsPerSec.toLocaleString()} rows/s`}
            </p>
          </div>
          <button type="button" className="btn-outline" onClick={onRunBenchmark} disabled={benchmarkLoading}>
            {benchmarkLoading ? 'Running 1w vs 4w...' : 'Run 1w vs 4w benchmark'}
          </button>
        </div>

        <div className="flow-grid">
          <div className="flow-box">
            <div className="flow-title">CSV feed</div>
            <div className="flow-sub">kpi_5min.csv (stream)</div>
            <div className="flow-metric mono">{counts.rawRowsRead.toLocaleString()} rows</div>
          </div>
          <div className="flow-box">
            <div className="flow-title">Bounded batches</div>
            <div className="flow-sub">500 rows each</div>
            <div className="flow-metric mono">{batchCount} batches</div>
          </div>
          <div className="flow-box">
            <div className="flow-title">Workers</div>
            <div className="flow-sub">{perfDisplay.workers} worker_threads</div>
            <div className="flow-metric mono">{counts.malformedRows} failures · R1 dedup</div>
          </div>
          <div className="flow-box">
            <div className="flow-title">TypedArray reducer</div>
            <div className="flow-sub">480 × 576 slots (highest seq)</div>
            <div className="flow-metric mono">{counts.cleanReadings.toLocaleString()} clean · {counts.duplicatesRemoved.toLocaleString()} dup</div>
          </div>
          <div className="flow-box">
            <div className="flow-title">Analytics</div>
            <div className="flow-sub">Rules R1–R7 &amp; sleeping</div>
            <div className="flow-metric mono">{counts.totalIncidents} incidents · 4 sleeping</div>
          </div>
          <div className="flow-box">
            <div className="flow-title">HTTP API</div>
            <div className="flow-sub">node:http + NOC-8061</div>
            <div className="flow-metric mono">this console</div>
          </div>
        </div>

        {lateIngest?.applied && (
          <div className="notice-banner" style={{ marginTop: 12, marginBottom: 0 }}>
            Late file appended incrementally without re-reading kpi_5min.csv: <strong>{lateIngest.file}</strong> ({lateIngest.rowsRead} rows in {lateIngest.durationMs} ms · {lateIngest.gapsFilled} gaps filled · {lateIngest.readingsReplaced} R1 replaced).
          </div>
        )}
      </div>

      <div className="pipeline-3col">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Run statistics</h2>
              <p className="card-sub">Current worker pool &amp; memory footprint</p>
            </div>
          </div>

          <div className="stat-tiles-2col">
            <div className="stat-mini">
              <div className="stat-mini-val mono">{perfDisplay.workers}</div>
              <div className="stat-mini-lbl">Workers</div>
            </div>
            <div className="stat-mini">
              <div className="stat-mini-val mono">500</div>
              <div className="stat-mini-lbl">Batch size</div>
            </div>
            <div className="stat-mini">
              <div className="stat-mini-val mono">{perfDisplay.durationMs} ms</div>
              <div className="stat-mini-lbl">Runtime</div>
            </div>
            <div className="stat-mini">
              <div className="stat-mini-val mono">{perfDisplay.rowsPerSec.toLocaleString()}</div>
              <div className="stat-mini-lbl">Rows / s</div>
            </div>
            <div className="stat-mini">
              <div className="stat-mini-val mono">{perfDisplay.rssMB} MB</div>
              <div className="stat-mini-lbl">Process RSS</div>
            </div>
            <div className="stat-mini">
              <div className="stat-mini-val mono">{counts.maxOutOfOrderMinutes} m</div>
              <div className="stat-mini-lbl">Max baseline lag (R2)</div>
            </div>
          </div>

          {benchmark && (
            <div className="notice-banner" style={{ marginBottom: 0 }}>
              <strong>1w vs 4w Benchmark:</strong> 1w = {benchmark.oneWorker.rowsPerSec.toLocaleString()} rows/s ({benchmark.oneWorker.durationMs} ms) · 4w = {benchmark.fourWorkers.rowsPerSec.toLocaleString()} rows/s ({benchmark.fourWorkers.durationMs} ms) · <strong>{benchmark.speedup}×</strong>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Data quality</h2>
              <p className="card-sub">Counts from streaming &amp; R1–R7 audit</p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 11, marginTop: 6 }}>
            {qualityBars.map((b) => (
              <div key={b.label} style={{ display: 'grid', gridTemplateColumns: '125px 1fr 56px', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#475569' }}>{b.label}</span>
                <div style={{ height: 14, background: '#f1f5f9', borderRadius: 4, overflow: 'hidden' }}>
                  <div style={{ width: `${Math.max(b.value > 0 ? 3 : 0, (b.value / maxQ) * 100)}%`, height: '100%', background: '#5b8291', borderRadius: 4 }} />
                </div>
                <span className="mono muted" style={{ fontSize: 11.5, textAlign: 'right' }}>{b.value.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Counter resets</h2>
              <p className="card-sub">{counts.counterRestarts} resets (counter dropped; traffic = new value). Click a dot to inspect cell.</p>
            </div>
          </div>

          <svg viewBox="0 0 360 190" className="svg-chart">
            {[0, 144, 288, 432, 575].map((s) => {
              const x = 66 + (s / 575) * 280;
              return (
                <g key={s}>
                  <line x1={x} y1={10} x2={x} y2={162} stroke="#eef2f6" />
                  <text x={x} y={178} textAnchor="middle" fontSize="8.5" fill="#64748b">
                    {formatUtcOrIst(new Date(Date.UTC(2026, 11, 7, 0, 0, 0) + s * 300_000).toISOString(), tz, { compact: true })}
                  </text>
                </g>
              );
            })}
            {uniqueResetCells.filter((_, i) => i % Math.max(1, Math.floor(uniqueResetCells.length / 8)) === 0).map((cid) => {
              const idx = yCellMap.get(cid);
              const y = 14 + (idx / Math.max(1, uniqueResetCells.length - 1)) * 144;
              return (
                <text key={cid} x="60" y={y + 3} textAnchor="end" fontSize="8" fontFamily="monospace" fill="#64748b">
                  {cid}
                </text>
              );
            })}
            {resetEvents.map((ev, idx) => {
              const x = 66 + (ev.slot / 575) * 280;
              const yIdx = yCellMap.get(ev.cell_id) || 0;
              const y = 14 + (yIdx / Math.max(1, uniqueResetCells.length - 1)) * 144;
              return (
                <circle
                  key={`${ev.cell_id}-${ev.slot}-${idx}`}
                  cx={x}
                  cy={y}
                  r="3.2"
                  fill="#d97706"
                  fillOpacity="0.82"
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoverReset(ev)}
                  onMouseLeave={() => setHoverReset(null)}
                  onClick={() => onSelectCell(ev.cell_id)}
                />
              );
            })}
          </svg>
          <div className="hover-strip mono">
            {hoverReset ? (
              <>
                <strong>{hoverReset.cell_id}</strong> ({hoverReset.vendor}) · {formatUtcOrIst(hoverReset.tsUtc, tz)} · New counter: {hoverReset.newBytesMB} MB
              </>
            ) : (
              <span className="muted">Hover a reset point for details; click to inspect cell.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
