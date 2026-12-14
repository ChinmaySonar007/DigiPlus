import React, { useMemo, useState } from 'react';
import { formatUtcOrIst } from '../utils/time.js';
import HeatmapView from './HeatmapView.jsx';

function Sparkline({ values, color }) {
  if (!values || values.length === 0) return null;
  const max = Math.max(1, ...values);
  const w = 160;
  const h = 28;
  const pts = values.map((v, i) => {
    const x = (i / Math.max(1, values.length - 1)) * w;
    const y = h - (v / max) * (h - 4) - 2;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${h} ${pts.join(' ')} ${w},${h}`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="sparkline-svg" preserveAspectRatio="none">
      <polygon points={area} fill={color} fillOpacity="0.14" />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

export default function OverviewView({
  summary,
  heatmap,
  incidentsData,
  sleepingData,
  filters,
  tz,
  onOpenHeatmap,
  onSelectCell,
}) {
  const [trendMode, setTrendMode] = useState('timeline'); // 'timeline' | 'compare'
  const [granularity, setGranularity] = useState('hourly'); // 'hourly' | 'daily'
  const [hoverTrafficIdx, setHoverTrafficIdx] = useState(null);
  const [hoverDailyIdx, setHoverDailyIdx] = useState(null);
  const [hoverPrbIdx, setHoverPrbIdx] = useState(null);

  const hourly = summary?.trends?.hourlyTraffic || [];

  const trafficSeries = useMemo(() => hourly.map((h) => h.trafficGB), [hourly]);
  const prbSeries = useMemo(
    () =>
      hourly.map((h) => {
        const vals = [h.ALPHA, h.BRAVO, h.CHARLIE].filter((v) => v !== null);
        return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
      }),
    [hourly]
  );

  if (!summary) return <div className="card">Loading network overview...</div>;

  const { answers, baselineAnswers, lateIngest, counts, maintenanceWindows } = summary;
  const base = baselineAnswers || answers;
  const totalTrafficDisplay = lateIngest?.applied
    ? answers.A6_total_traffic_gb
    : answers.A2_total_traffic_gb;
  const unplannedDisplay = lateIngest?.applied
    ? answers.A7_unplanned_incidents
    : answers.A3_unplanned_incidents;

  const decommCount = heatmap ? heatmap.cells.filter((c) => c.status === 'decommissioned').length : 6;
  const siteCount = heatmap ? new Set(heatmap.cells.map((c) => c.site_id)).size : 160;
  const sleepingIds = answers.A5_sleeping_cells ? answers.A5_sleeping_cells.split(',').filter(Boolean) : [];
  const watchlistCount = (sleepingData?.topCandidates || []).filter((c) => !c.isSleeping).length;

  const day1Hours = hourly.slice(0, 24);
  const day2Hours = hourly.slice(24, 48);

  const handleSvgHover = (e, count, padL, plotW, setter) => {
    if (count === 0) return;
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const viewW = svg.viewBox.baseVal.width || 420;
    const xSvg = ((e.clientX - rect.left) / rect.width) * viewW;
    const ratio = Math.max(0, Math.min(1, (xSvg - padL) / plotW));
    setter(Math.round(ratio * (count - 1)));
  };

  const renderTrafficTrend = () => {
    if (hourly.length === 0) {
      return <div className="empty-state">No hourly trend data available yet.</div>;
    }

    if (granularity === 'daily') {
      const d1Sum = day1Hours.reduce((a, b) => a + b.trafficGB, 0);
      const d2Sum = day2Hours.reduce((a, b) => a + b.trafficGB, 0);
      const maxD = Math.max(1, d1Sum, d2Sum);
      const bars = [
        { label: 'Day 1 (24h)', val: d1Sum, x: 75, color: '#0f766e', hrs: day1Hours.length },
        { label: 'Day 2 (24h)', val: d2Sum, x: 205, color: '#2563eb', hrs: day2Hours.length },
      ];
      return (
        <div>
          <svg viewBox="0 0 360 140" className="svg-chart">
            {bars.map((b, idx) => {
              const barH = (b.val / maxD) * 90;
              const isHover = hoverDailyIdx === idx;
              return (
                <g
                  key={b.label}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoverDailyIdx(idx)}
                  onMouseLeave={() => setHoverDailyIdx(null)}
                >
                  <rect
                    x={b.x}
                    y={108 - barH}
                    width={75}
                    height={barH}
                    rx="4"
                    fill={b.color}
                    opacity={hoverDailyIdx === null || isHover ? 1 : 0.65}
                  />
                  <text x={b.x + 37} y={102 - barH} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">
                    {b.val.toFixed(2)} GB
                  </text>
                  <text x={b.x + 37} y={126} textAnchor="middle" fontSize="11" fill="#64748b">
                    {b.label}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className="hover-strip mono">
            {hoverDailyIdx !== null ? (
              <>
                <strong>{bars[hoverDailyIdx].label}:</strong> {bars[hoverDailyIdx].val.toFixed(2)} GB ({bars[hoverDailyIdx].hrs} hours · avg {(bars[hoverDailyIdx].val / Math.max(1, bars[hoverDailyIdx].hrs)).toFixed(2)} GB/hr)
              </>
            ) : (
              <span className="muted">Hover a bar to inspect daily volume breakdown.</span>
            )}
          </div>
        </div>
      );
    }

    const w = 420;
    const h = 135;
    const padL = 40;
    const plotW = w - padL - 10;
    const plotH = 98;

    if (trendMode === 'compare') {
      const maxVal = Math.max(1, ...hourly.map((x) => x.trafficGB));
      const toPts = (arr) =>
        arr
          .map((pt, i) => {
            const x = padL + (i / 23) * plotW;
            const y = 12 + plotH - (pt.trafficGB / maxVal) * plotH;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ');
      const hIdx = hoverTrafficIdx !== null ? Math.min(23, hoverTrafficIdx) : null;
      const hx = hIdx !== null ? padL + (hIdx / 23) * plotW : null;
      const d1Pt = hIdx !== null ? day1Hours[hIdx] : null;
      const d2Pt = hIdx !== null ? day2Hours[hIdx] : null;

      return (
        <div>
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="svg-chart"
            style={{ cursor: 'crosshair' }}
            onMouseMove={(e) => handleSvgHover(e, 24, padL, plotW, setHoverTrafficIdx)}
            onMouseLeave={() => setHoverTrafficIdx(null)}
          >
            {[0, 0.5, 1].map((f) => {
              const y = 12 + plotH - f * plotH;
              return (
                <g key={f}>
                  <line x1={padL} y1={y} x2={w - 10} y2={y} stroke="#e2e8f0" />
                  <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                    {Math.round(maxVal * f)}
                  </text>
                </g>
              );
            })}
            <polyline points={toPts(day1Hours)} fill="none" stroke="#0f766e" strokeWidth="2" />
            <polyline points={toPts(day2Hours)} fill="none" stroke="#2563eb" strokeWidth="2" strokeDasharray="4,3" />
            {hIdx !== null && d1Pt && d2Pt && (
              <>
                <line x1={hx} y1={10} x2={hx} y2={12 + plotH} stroke="#94a3b8" strokeDasharray="2,2" />
                <circle cx={hx} cy={12 + plotH - (d1Pt.trafficGB / maxVal) * plotH} r="3.8" fill="#0f766e" stroke="#fff" strokeWidth="1.2" />
                <circle cx={hx} cy={12 + plotH - (d2Pt.trafficGB / maxVal) * plotH} r="3.8" fill="#2563eb" stroke="#fff" strokeWidth="1.2" />
              </>
            )}
            {[0, 6, 12, 18, 23].map((hr) => (
              <text key={hr} x={padL + (hr / 23) * plotW} y={128} textAnchor="middle" fontSize="9.5" fill="#64748b">
                {String(hr).padStart(2, '0')}h {tz}
              </text>
            ))}
          </svg>
          <div className="hover-strip mono">
            {hIdx !== null && d1Pt && d2Pt ? (
              <>
                <strong>Hour {String(hIdx).padStart(2, '0')}:00:</strong>{' '}
                <span style={{ color: '#0f766e' }}>Day 1: {d1Pt.trafficGB} GB</span> ·{' '}
                <span style={{ color: '#2563eb' }}>Day 2: {d2Pt.trafficGB} GB</span>
              </>
            ) : (
              <span className="muted">Hover graph to compare Day 1 vs Day 2 hourly traffic.</span>
            )}
          </div>
        </div>
      );
    }

    const maxVal = Math.max(1, ...hourly.map((x) => x.trafficGB));
    const pts = hourly
      .map((pt, i) => {
        const x = padL + (i / 47) * plotW;
        const y = 12 + plotH - (pt.trafficGB / maxVal) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    const area = `${padL},${12 + plotH} ${pts} ${padL + plotW},${12 + plotH}`;
    const hIdx = hoverTrafficIdx !== null ? Math.min(47, hoverTrafficIdx) : null;
    const hPt = hIdx !== null ? hourly[hIdx] : null;
    const hx = hIdx !== null ? padL + (hIdx / 47) * plotW : null;

    return (
      <div>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="svg-chart"
          style={{ cursor: 'crosshair' }}
          onMouseMove={(e) => handleSvgHover(e, hourly.length, padL, plotW, setHoverTrafficIdx)}
          onMouseLeave={() => setHoverTrafficIdx(null)}
        >
          {[0, 0.5, 1].map((f) => {
            const y = 12 + plotH - f * plotH;
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={w - 10} y2={y} stroke="#e2e8f0" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                  {Math.round(maxVal * f)}
                </text>
              </g>
            );
          })}
          <polygon points={area} fill="#0d9488" fillOpacity="0.14" />
          <polyline points={pts} fill="none" stroke="#0f766e" strokeWidth="2" />
          {hIdx !== null && hPt && (
            <>
              <line x1={hx} y1={10} x2={hx} y2={12 + plotH} stroke="#94a3b8" strokeDasharray="2,2" />
              <circle
                cx={hx}
                cy={12 + plotH - (hPt.trafficGB / maxVal) * plotH}
                r="4"
                fill="#0f766e"
                stroke="#ffffff"
                strokeWidth="1.4"
              />
            </>
          )}
          {[0, 12, 24, 36, 47].map((i) => (
            <text key={i} x={padL + (i / 47) * plotW} y={128} textAnchor="middle" fontSize="9.5" fill="#64748b">
              {hourly[i] ? formatUtcOrIst(hourly[i].tsUtc, tz, { compact: true }) : ''}
            </text>
          ))}
        </svg>
        <div className="hover-strip mono">
          {hPt ? (
            <>
              <strong>{formatUtcOrIst(hPt.tsUtc, tz)}:</strong> {hPt.trafficGB.toLocaleString()} GB/hr
            </>
          ) : (
            <span className="muted">Hover graph to inspect hourly downlink volume.</span>
          )}
        </div>
      </div>
    );
  };

  const renderVendorPrb = () => {
    if (hourly.length === 0) {
      return <div className="empty-state">No hourly vendor PRB data available yet.</div>;
    }

    const w = 420;
    const h = 135;
    const padL = 36;
    const plotW = w - padL - 10;
    const plotH = 98;

    const lineFor = (key) =>
      hourly
        .map((pt, i) => {
          if (pt[key] === null) return null;
          const x = padL + (i / 47) * plotW;
          const y = 12 + plotH - (pt[key] / 100) * plotH;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .filter(Boolean)
        .join(' ');

    const hIdx = hoverPrbIdx !== null ? Math.min(47, hoverPrbIdx) : null;
    const hPt = hIdx !== null ? hourly[hIdx] : null;
    const hx = hIdx !== null ? padL + (hIdx / 47) * plotW : null;

    return (
      <div>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="svg-chart"
          style={{ cursor: 'crosshair' }}
          onMouseMove={(e) => handleSvgHover(e, hourly.length, padL, plotW, setHoverPrbIdx)}
          onMouseLeave={() => setHoverPrbIdx(null)}
        >
          {[0, 25, 50, 75, 100].map((v) => {
            const y = 12 + plotH - (v / 100) * plotH;
            return (
              <g key={v}>
                <line x1={padL} y1={y} x2={w - 10} y2={y} stroke="#e2e8f0" />
                <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="9" fill="#64748b">{v}%</text>
              </g>
            );
          })}
          <polyline points={lineFor('ALPHA')} fill="none" stroke="#0f766e" strokeWidth="1.8" />
          <polyline points={lineFor('BRAVO')} fill="none" stroke="#2563eb" strokeWidth="1.8" />
          <polyline points={lineFor('CHARLIE')} fill="none" stroke="#d97706" strokeWidth="1.8" strokeDasharray="3,2" />
          {hIdx !== null && hPt && (
            <>
              <line x1={hx} y1={10} x2={hx} y2={12 + plotH} stroke="#94a3b8" strokeDasharray="2,2" />
              {hPt.ALPHA !== null && <circle cx={hx} cy={12 + plotH - (hPt.ALPHA / 100) * plotH} r="3.5" fill="#0f766e" stroke="#fff" strokeWidth="1.1" />}
              {hPt.BRAVO !== null && <circle cx={hx} cy={12 + plotH - (hPt.BRAVO / 100) * plotH} r="3.5" fill="#2563eb" stroke="#fff" strokeWidth="1.1" />}
              {hPt.CHARLIE !== null && <circle cx={hx} cy={12 + plotH - (hPt.CHARLIE / 100) * plotH} r="3.5" fill="#d97706" stroke="#fff" strokeWidth="1.1" />}
            </>
          )}
          {[0, 12, 24, 36, 47].map((i) => (
            <text key={i} x={padL + (i / 47) * plotW} y={128} textAnchor="middle" fontSize="9.5" fill="#64748b">
              {hourly[i] ? formatUtcOrIst(hourly[i].tsUtc, tz, { compact: true }) : ''}
            </text>
          ))}
        </svg>
        <div className="hover-strip mono">
          {hPt ? (
            <>
              <strong>{formatUtcOrIst(hPt.tsUtc, tz)}:</strong>{' '}
              <span style={{ color: '#0f766e' }}>ALPHA {hPt.ALPHA ?? '—'}%</span> ·{' '}
              <span style={{ color: '#2563eb' }}>BRAVO {hPt.BRAVO ?? '—'}%</span> ·{' '}
              <span style={{ color: '#d97706' }}>CHARLIE {hPt.CHARLIE ?? '—'}%</span>
            </>
          ) : (
            <span className="muted">Hover graph to inspect hourly PRB % per vendor.</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="page-intro">
        <h1>Network overview</h1>
        <p>
          Historical replay of {counts.cleanReadings.toLocaleString()} clean readings from {formatUtcOrIst('2026-12-07T00:00:00Z', tz)} to {formatUtcOrIst('2026-12-09T00:00:00Z', tz)}.
          Header filters apply to the heatmap; the KPI strip reflects network totals.
        </p>
      </div>

      {!summary.trends && (
        <div className="error-banner">
          Old backend process detected on port 3001 (missing <code>trends</code> data). Stop the previous <code>node</code> process and restart <code>node backend/src/server.js</code>, then refresh.
        </div>
      )}

      {lateIngest?.applied && (
        <div className="notice-banner">
          Figures include the change request: <strong>{lateIngest.rowsRead}</strong> late rows ({lateIngest.gapsFilled} gaps filled, {lateIngest.readingsReplaced} R1 replaced) and the <strong>{summary.minIncidentIntervals}-interval</strong> incident rule. Before the change: <strong>{base.A2_total_traffic_gb} GB</strong> total traffic and <strong>{base.A3_unplanned_incidents}</strong> unplanned incidents.
        </div>
      )}

      <div className="overview-kpis">
        <div className="kpi-tile">
          <div className="kpi-tile-label">Cells / sites</div>
          <div className="kpi-tile-val mono">{counts.totalCells} <span className="unit">/ {siteCount}</span></div>
          <div className="kpi-tile-sub">{decommCount} decommissioned</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-tile-label">Clean readings</div>
          <div className="kpi-tile-val mono">{counts.cleanReadings.toLocaleString()}</div>
          <div className="kpi-tile-sub">of {counts.rawRowsRead.toLocaleString()} raw · {counts.duplicatesRemoved.toLocaleString()} dupes</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-tile-label">Total traffic</div>
          <div className="kpi-tile-val mono">
            {Number(totalTrafficDisplay).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="unit">GB</span>
          </div>
          <div className="kpi-tile-sub">48 h, 1 GB = 10⁹ bytes</div>
          <Sparkline values={trafficSeries} color="#0f766e" />
        </div>

        <div className="kpi-tile">
          <div className="kpi-tile-label">Mean PRB</div>
          <div className="kpi-tile-val mono">{answers.A4_mean_prb_pct} <span className="unit">%</span></div>
          <div className="kpi-tile-sub">{(counts.cleanReadings - counts.emptyPrbCount).toLocaleString()} readings, normalised</div>
          <Sparkline values={prbSeries} color="#0284c7" />
        </div>

        <div className="kpi-tile rose">
          <div className="kpi-tile-label">Unplanned incidents</div>
          <div className="kpi-tile-val mono">{unplannedDisplay}</div>
          <div className="kpi-tile-sub">{counts.totalIncidents} site incidents in total</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-tile-label">Planned incidents</div>
          <div className="kpi-tile-val mono">{counts.plannedIncidents}</div>
          <div className="kpi-tile-sub">{maintenanceWindows?.length || 9} maintenance windows</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-tile-label">Sleeping suspects</div>
          <div className="kpi-tile-val amber mono">{sleepingIds.length}</div>
          <div className="kpi-tile-sub">high confidence · {watchlistCount} quiet watchlist</div>
        </div>
      </div>

      <div className="overview-grid">
        <HeatmapView
          heatmap={heatmap}
          incidentsData={incidentsData}
          maintenanceWindows={maintenanceWindows}
          filters={filters}
          tz={tz}
          previewMode
          onOpenFullView={onOpenHeatmap}
          onSelectCell={onSelectCell}
        />

        <div className="stack-col">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Traffic trend</h2>
                <p className="card-sub">Downlink volume (GB) — all cells</p>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <div className="seg-pill-group">
                  <button type="button" className={`seg-pill ${trendMode === 'timeline' ? 'active' : ''}`} onClick={() => setTrendMode('timeline')}>Timeline</button>
                  <button type="button" className={`seg-pill ${trendMode === 'compare' ? 'active' : ''}`} onClick={() => setTrendMode('compare')}>Day 1 vs 2</button>
                </div>
                <div className="seg-pill-group">
                  <button type="button" className={`seg-pill ${granularity === 'hourly' ? 'active' : ''}`} onClick={() => setGranularity('hourly')}>Hourly</button>
                  <button type="button" className={`seg-pill ${granularity === 'daily' ? 'active' : ''}`} onClick={() => setGranularity('daily')}>Daily</button>
                </div>
              </div>
            </div>
            {renderTrafficTrend()}
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">PRB utilisation by vendor</h2>
                <p className="card-sub">Hourly mean normalised PRB % (CHARLIE ratio × 100)</p>
              </div>
              <div style={{ display: 'flex', gap: 10, fontSize: 11 }}>
                <span className="legend-item"><span className="swatch" style={{ background: '#0f766e' }} /> ALPHA</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#2563eb' }} /> BRAVO</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#d97706' }} /> CHARLIE</span>
              </div>
            </div>
            {renderVendorPrb()}
          </div>
        </div>
      </div>
    </div>
  );
}
