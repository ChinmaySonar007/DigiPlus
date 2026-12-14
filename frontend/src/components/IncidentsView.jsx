import React, { useMemo, useState } from 'react';
import { formatUtcOrIst } from '../utils/time.js';

export default function IncidentsView({
  incidentsData,
  maintenanceWindows,
  filters,
  tz = 'UTC',
  onFilterSite,
  onSelectCell,
}) {
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [freqMode, setFreqMode] = useState('site'); // 'site' | 'cell'
  const [selectedHour, setSelectedHour] = useState(null);
  const [hoverHour, setHoverHour] = useState(null);
  const [hoverSlice, setHoverSlice] = useState(null);
  const [hoverDur, setHoverDur] = useState(null);
  const [showMaint, setShowMaint] = useState(false);

  const incidents = incidentsData?.incidents || [];
  const minSlots = incidentsData?.minIncidentIntervals || 3;

  const baseFiltered = useMemo(() => {
    const q = (filters?.search || '').trim().toUpperCase();
    const site = filters?.site || 'ALL';
    const vendor = filters?.vendor || 'ALL';
    const cluster = filters?.cluster || 'ALL';

    return incidents.filter((inc) => {
      if (site !== 'ALL' && inc.site_id !== site) return false;
      if (vendor !== 'ALL' && inc.vendor !== vendor) return false;
      if (cluster !== 'ALL' && inc.cluster !== cluster) return false;
      if (
        q &&
        !inc.site_id.includes(q) &&
        !inc.id.includes(q) &&
        !inc.cells.some((c) => c.includes(q)) &&
        !(inc.maintenanceTicket || '').includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [incidents, filters]);

  const tableRows = useMemo(() => {
    return baseFiltered.filter((inc) => {
      if (typeFilter === 'UNPLANNED' && inc.planned) return false;
      if (typeFilter === 'PLANNED' && !inc.planned) return false;
      if (selectedHour !== null && Math.floor(inc.startSlot / 12) !== selectedHour) return false;
      return true;
    });
  }, [baseFiltered, typeFilter, selectedHour]);

  // 24 two-hour buckets or 48 hourly buckets for Incident frequency
  const freqBuckets = useMemo(() => {
    const buckets = Array.from({ length: 48 }, (_, h) => ({ hour: h, unplanned: 0, planned: 0 }));
    for (const inc of baseFiltered) {
      if (freqMode === 'site') {
        const h = Math.min(47, Math.floor(inc.startSlot / 12));
        if (inc.planned) buckets[h].planned += 1;
        else buckets[h].unplanned += 1;
      } else {
        for (const co of inc.cellOutages || []) {
          const h = Math.min(47, Math.floor(co.startSlot / 12));
          if (inc.planned) buckets[h].planned += 1;
          else buckets[h].unplanned += 1;
        }
      }
    }
    return buckets;
  }, [baseFiltered, freqMode]);

  const durationBuckets = useMemo(() => {
    const defs = [
      { label: '15 min', min: 0, max: 15, unplanned: 0, planned: 0 },
      { label: '20–30 min', min: 16, max: 30, unplanned: 0, planned: 0 },
      { label: '35–60 min', min: 31, max: 60, unplanned: 0, planned: 0 },
      { label: '1–3 h', min: 61, max: 180, unplanned: 0, planned: 0 },
      { label: '> 3 h', min: 181, max: Infinity, unplanned: 0, planned: 0 },
    ];
    for (const inc of baseFiltered) {
      const b = defs.find((d) => inc.durationMinutes >= d.min && inc.durationMinutes <= d.max);
      if (b) {
        if (inc.planned) b.planned++;
        else b.unplanned++;
      }
    }
    return defs;
  }, [baseFiltered]);

  const mostAffectedSites = useMemo(() => {
    const map = new Map();
    for (const inc of baseFiltered) {
      map.set(inc.site_id, (map.get(inc.site_id) || 0) + inc.durationMinutes);
    }
    return Array.from(map.entries())
      .map(([site_id, minutes]) => ({ site_id, minutes }))
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 10);
  }, [baseFiltered]);

  const unplannedCount = baseFiltered.filter((i) => !i.planned).length;
  const plannedCount = baseFiltered.filter((i) => i.planned).length;
  const totalCount = Math.max(1, unplannedCount + plannedCount);

  const usedTickets = useMemo(() => {
    const s = new Set();
    incidents.forEach((i) => i.maintenanceTicket && s.add(i.maintenanceTicket));
    return s;
  }, [incidents]);

  const maxFreq = Math.max(1, ...freqBuckets.map((b) => b.unplanned + b.planned));
  const maxDur = Math.max(1, ...durationBuckets.map((b) => b.unplanned + b.planned));
  const maxSiteMin = Math.max(1, ...mostAffectedSites.map((s) => s.minutes));

  // Donut math
  const r = 48;
  const circ = 2 * Math.PI * r;
  const plannedArc = (plannedCount / totalCount) * circ;
  const unplannedArc = (unplannedCount / totalCount) * circ;

  return (
    <div>
      <div className="page-intro">
        <h1>Incidents</h1>
        <p>
          Site incidents merge overlapping cell outages (a cell is down only when avail_sec = 0; at least {minSlots} consecutive intervals).
        </p>
      </div>

      <div className="charts-3col">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Incident frequency</h2>
              <p className="card-sub">Incidents starting in each hour. Click a bar to filter.</p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {selectedHour !== null && (
                <button type="button" className="btn-outline" onClick={() => setSelectedHour(null)}>Clear hour</button>
              )}
              <div className="seg-pill-group">
                <button type="button" className={`seg-pill ${freqMode === 'site' ? 'active' : ''}`} onClick={() => setFreqMode('site')}>Site</button>
                <button type="button" className={`seg-pill ${freqMode === 'cell' ? 'active' : ''}`} onClick={() => setFreqMode('cell')}>Cell</button>
              </div>
            </div>
          </div>

          <svg viewBox="0 0 480 155" className="svg-chart">
            {[0, 1, 2, 3].map((v) => {
              const frac = v / Math.max(3, maxFreq);
              const y = 122 - frac * 98;
              return (
                <g key={v}>
                  <line x1="24" y1={y} x2="472" y2={y} stroke="#eef2f6" />
                  <text x="18" y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">{v}</text>
                </g>
              );
            })}
            {freqBuckets.map((b, i) => {
              const x = 26 + i * 9.2;
              const tot = b.unplanned + b.planned;
              const hUnp = (b.unplanned / Math.max(3, maxFreq)) * 98;
              const hPln = (b.planned / Math.max(3, maxFreq)) * 98;
              const active = selectedHour === i;
              return (
                <g
                  key={b.hour}
                  style={{ cursor: tot > 0 ? 'pointer' : 'default' }}
                  onMouseEnter={() => setHoverHour(b)}
                  onMouseLeave={() => setHoverHour(null)}
                  onClick={() => tot > 0 && setSelectedHour(active ? null : i)}
                >
                  {active && <rect x={x - 1} y={16} width={8.5} height={108} fill="#e0f2fe" />}
                  {hUnp > 0 && <rect x={x} y={122 - hUnp} width={6.5} height={hUnp} fill="#d94848" rx="1" />}
                  {hPln > 0 && <rect x={x} y={122 - hUnp - hPln} width={6.5} height={hPln} fill="#0f766e" rx="1" />}
                  {i % 8 === 0 && (
                    <text x={x + 3} y={142} textAnchor="middle" fontSize="9" fill="#64748b">
                      {formatUtcOrIst(new Date(Date.UTC(2026, 11, 7, 0, 0, 0) + i * 3600_000).toISOString(), tz, { compact: true })}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          <div className="hover-strip mono">
            {hoverHour ? (
              <>
                <strong>{formatUtcOrIst(new Date(Date.UTC(2026, 11, 7, 0, 0, 0) + hoverHour.hour * 3600_000).toISOString(), tz)}:</strong>{' '}
                {hoverHour.unplanned} unplanned, {hoverHour.planned} planned
              </>
            ) : (
              <span className="muted">Hover any hour bar for details; click to filter.</span>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Planned vs unplanned</h2>
              <p className="card-sub">Merged site incidents. Click a slice to filter.</p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: 6 }}>
            <svg viewBox="0 0 140 140" width="140" height="140">
              <circle
                cx="70"
                cy="70"
                r={r}
                fill="none"
                stroke="#0f766e"
                strokeWidth="22"
                strokeDasharray={`${plannedArc} ${circ}`}
                transform="rotate(-90 70 70)"
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoverSlice('planned')}
                onMouseLeave={() => setHoverSlice(null)}
                onClick={() => setTypeFilter((t) => (t === 'PLANNED' ? 'ALL' : 'PLANNED'))}
              />
              <circle
                cx="70"
                cy="70"
                r={r}
                fill="none"
                stroke="#d94848"
                strokeWidth="22"
                strokeDasharray={`${unplannedArc} ${circ}`}
                strokeDashoffset={-plannedArc}
                transform="rotate(-90 70 70)"
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoverSlice('unplanned')}
                onMouseLeave={() => setHoverSlice(null)}
                onClick={() => setTypeFilter((t) => (t === 'UNPLANNED' ? 'ALL' : 'UNPLANNED'))}
              />
              <text x="70" y="67" textAnchor="middle" fontSize="18" fontWeight="700" fill="#0f172a">
                {hoverSlice === 'planned' ? plannedCount : hoverSlice === 'unplanned' ? unplannedCount : baseFiltered.length}
              </text>
              <text x="70" y="82" textAnchor="middle" fontSize="10" fill="#64748b">
                {hoverSlice ? hoverSlice : 'incidents'}
              </text>
            </svg>
            <div style={{ display: 'flex', gap: 14, fontSize: 12, marginTop: 4 }}>
              <span className="legend-item"><span className="swatch" style={{ background: '#d94848' }} /> Unplanned ({unplannedCount}, {Math.round((unplannedCount / totalCount) * 100)}%)</span>
              <span className="legend-item"><span className="swatch" style={{ background: '#0f766e' }} /> Planned ({plannedCount}, {Math.round((plannedCount / totalCount) * 100)}%)</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Incident duration</h2>
              <p className="card-sub">Number of site incidents by length</p>
            </div>
          </div>

          <svg viewBox="0 0 280 155" className="svg-chart">
            {[0, 0.5, 1].map((f) => {
              const y = 122 - f * 96;
              return (
                <g key={f}>
                  <line x1="26" y1={y} x2="270" y2={y} stroke="#eef2f6" />
                  <text x="20" y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">{Math.round(maxDur * f)}</text>
                </g>
              );
            })}
            {durationBuckets.map((b, i) => {
              const x = 38 + i * 46;
              const hUnp = (b.unplanned / maxDur) * 96;
              const hPln = (b.planned / maxDur) * 96;
              return (
                <g
                  key={b.label}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoverDur(b)}
                  onMouseLeave={() => setHoverDur(null)}
                >
                  {hUnp > 0 && <rect x={x} y={122 - hUnp} width="22" height={hUnp} fill="#d94848" rx="2" />}
                  {hPln > 0 && <rect x={x} y={122 - hUnp - hPln} width="22" height={hPln} fill="#0f766e" rx="2" />}
                  <text x={x + 11} y={138} textAnchor="middle" fontSize="9.5" fill="#64748b">{b.label}</text>
                </g>
              );
            })}
          </svg>
          <div className="hover-strip mono">
            {hoverDur ? (
              <>
                <strong>{hoverDur.label}:</strong> {hoverDur.unplanned} unplanned, {hoverDur.planned} planned
              </>
            ) : (
              <span className="muted">Hover a duration bucket for breakdown.</span>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Most affected sites</h2>
            <p className="card-sub">Total incident minutes per site. Click a bar to filter by site.</p>
          </div>
          {filters?.site && filters.site !== 'ALL' && (
            <button type="button" className="btn-outline" onClick={() => onFilterSite('ALL')}>
              Clear site ({filters.site})
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {mostAffectedSites.map((s) => (
            <div
              key={s.site_id}
              style={{ display: 'grid', gridTemplateColumns: '80px 1fr 56px', gap: 10, alignItems: 'center', cursor: 'pointer' }}
              onClick={() => onFilterSite(filters?.site === s.site_id ? 'ALL' : s.site_id)}
            >
              <span className="mono" style={{ fontSize: 12, color: '#334155' }}>{s.site_id}</span>
              <div style={{ height: 14, background: '#f1f5f9', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: `${(s.minutes / maxSiteMin) * 100}%`, height: '100%', background: '#10353b', borderRadius: 4 }} />
              </div>
              <span className="mono muted" style={{ fontSize: 11.5, textAlign: 'right' }}>{s.minutes}m</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Site incidents ({tableRows.length})</h2>
            <p className="card-sub">Click any cell ID to inspect its 48h timeline.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="seg-pill-group">
              <button type="button" className={`seg-pill ${typeFilter === 'ALL' ? 'active' : ''}`} onClick={() => setTypeFilter('ALL')}>All ({baseFiltered.length})</button>
              <button type="button" className={`seg-pill ${typeFilter === 'UNPLANNED' ? 'active' : ''}`} onClick={() => setTypeFilter('UNPLANNED')}>Unplanned ({unplannedCount})</button>
              <button type="button" className={`seg-pill ${typeFilter === 'PLANNED' ? 'active' : ''}`} onClick={() => setTypeFilter('PLANNED')}>Planned ({plannedCount})</button>
            </div>
            <button type="button" className="btn-outline" onClick={() => setShowMaint((v) => !v)}>
              {showMaint ? 'Hide maintenance windows' : `Approved windows (${maintenanceWindows?.length || 0})`}
            </button>
          </div>
        </div>

        {showMaint && maintenanceWindows && (
          <div className="table-wrap" style={{ marginBottom: 14, border: '1px solid #e2e8f0', borderRadius: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Site</th>
                  <th>Activity</th>
                  <th>Start ({tz})</th>
                  <th>End ({tz})</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {maintenanceWindows.map((w) => {
                  const matched = usedTickets.has(w.ticket);
                  return (
                    <tr key={w.ticket}>
                      <td className="mono">{w.ticket}</td>
                      <td className="mono">{w.site_id}</td>
                      <td>{w.activity}</td>
                      <td className="mono">{formatUtcOrIst(w.start_utc, tz)}</td>
                      <td className="mono">{formatUtcOrIst(w.end_utc, tz)}</td>
                      <td>
                        <span className={`badge ${matched ? 'badge-teal' : 'badge-muted'}`}>
                          {matched ? 'Outage Matched' : 'No Outage'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Type</th>
                <th>Site</th>
                <th>Vendor / Cluster</th>
                <th>Cells</th>
                <th>Start ({tz})</th>
                <th>End ({tz})</th>
                <th>Duration</th>
                <th>Ticket</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((inc) => (
                <tr key={inc.id}>
                  <td className="mono">{inc.id}</td>
                  <td>
                    <span className={`badge ${inc.planned ? 'badge-teal' : 'badge-red'}`}>
                      {inc.planned ? 'Planned' : 'Unplanned'}
                    </span>
                  </td>
                  <td className="mono">{inc.site_id}</td>
                  <td>{inc.vendor} · {inc.cluster}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {inc.cells.map((cid) => (
                        <button key={cid} type="button" className="cell-link-btn mono" onClick={() => onSelectCell(cid)}>
                          {cid}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="mono">{formatUtcOrIst(inc.startUtc, tz)}</td>
                  <td className="mono">{formatUtcOrIst(inc.endUtc, tz)}</td>
                  <td className="mono">{inc.durationMinutes}m ({inc.intervals} slots)</td>
                  <td>{inc.maintenanceTicket ? `${inc.maintenanceTicket} · ${inc.maintenanceActivity}` : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
