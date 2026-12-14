import React, { useEffect, useState } from 'react';
import { getCellDetail } from '../api.js';
import { formatUtcOrIst } from '../utils/time.js';

function SeriesChart({ title, series, getValue, color, unit, maxOverride, hoverSlot, onHoverSlot }) {
  const values = series.map((pt) => (pt.present ? getValue(pt) : null));
  const numericVals = values.filter((v) => v !== null && Number.isFinite(v));
  const maxVal = maxOverride ?? Math.max(1, ...numericVals);

  const w = 720;
  const h = 92;

  let pathD = '';
  let penDown = false;

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) {
      penDown = false;
      continue;
    }
    const x = (i / (values.length - 1)) * w;
    const y = h - (v / maxVal) * (h - 6) - 3;
    pathD += `${penDown ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `;
    penDown = true;
  }

  const hx = hoverSlot !== null ? (hoverSlot / (values.length - 1)) * w : null;
  const hVal = hoverSlot !== null ? values[hoverSlot] : null;
  const hy = hVal !== null && Number.isFinite(hVal) ? h - (hVal / maxVal) * (h - 6) - 3 : null;

  function handleMouseMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onHoverSlot(Math.round(ratio * (values.length - 1)));
  }

  return (
    <div className="detail-chart">
      <div className="detail-chart-title">
        <span>{title}</span>
        <span className="mono muted">
          {hVal !== null && Number.isFinite(hVal) ? `${hVal.toFixed(1)} ${unit}` : `max: ${maxVal.toFixed(1)} ${unit}`}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="svg-chart"
        style={{ cursor: 'crosshair' }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => onHoverSlot(null)}
      >
        <line x1={w / 2} y1={0} x2={w / 2} y2={h} stroke="#cbd5e1" strokeDasharray="3,3" />
        <path d={pathD} fill="none" stroke={color} strokeWidth="1.6" />
        {hx !== null && (
          <>
            <line x1={hx} y1={0} x2={hx} y2={h} stroke="#94a3b8" strokeDasharray="2,2" />
            {hy !== null && <circle cx={hx} cy={hy} r="3.8" fill={color} stroke="#fff" strokeWidth="1.2" />}
          </>
        )}
      </svg>
    </div>
  );
}

export default function CellDetailModal({ cellId, tz = 'UTC', onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [hoverSlot, setHoverSlot] = useState(null);

  useEffect(() => {
    if (!cellId) return;
    let cancelled = false;
    setData(null);
    setError(null);
    setHoverSlot(null);
    getCellDetail(cellId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [cellId]);

  if (!cellId) return null;

  const hoverPt = data && hoverSlot !== null ? data.series[hoverSlot] : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="mono" style={{ margin: 0 }}>{cellId}</h2>
            {data && (
              <p className="muted">
                Site {data.cell.site_id} · {data.cell.cluster} · {data.cell.vendor} · {data.cell.band_mhz} MHz · Status: {data.cell.status}
                {data.cell.decommissioned_at ? ` (${formatUtcOrIst(data.cell.decommissioned_at, tz)})` : ''}
              </p>
            )}
          </div>
          <button type="button" className="btn-outline" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}
        {!data && !error && <div className="muted">Loading 48h telemetry for {cellId}...</div>}

        {data && (
          <div>
            <div className="modal-stats">
              <div><span>Clean Readings</span><strong className="mono">{data.cell.cleanReadings} / 576</strong></div>
              <div><span>48h Traffic</span><strong className="mono">{data.cell.totalTrafficGB} GB</strong></div>
              <div><span>Restarts</span><strong className="mono">{data.cell.restarts}</strong></div>
              <div><span>Mean PRB</span><strong className="mono">{data.cell.meanPrbPct ?? '—'}%</strong></div>
              <div><span>Down Slots</span><strong className="mono">{data.cell.downIntervals}</strong></div>
            </div>

            {data.sleepingInfo && (
              <div className="notice-banner" style={{ marginBottom: 12 }}>
                <strong>Sleeping Window ({data.sleepingInfo.isSleeping ? 'High-confidence' : 'Watchlist'}):</strong>{' '}
                {formatUtcOrIst(data.sleepingInfo.startUtc, tz)} → {formatUtcOrIst(data.sleepingInfo.endUtc, tz)} ({data.sleepingInfo.durationMinutes} min) ·
                Day 1 mean RRC {data.sleepingInfo.day1MeanRrc} ({data.sleepingInfo.day1TrafficMB} MB) vs Day 2 {data.sleepingInfo.day2TrafficMB} MB
              </div>
            )}

            <div className="hover-strip mono" style={{ marginBottom: 10 }}>
              {hoverPt ? (
                hoverPt.present ? (
                  <>
                    <strong>Slot {hoverPt.slot} ({formatUtcOrIst(hoverPt.tsUtc, tz)}):</strong>{' '}
                    Traffic {(hoverPt.trafficBytes / 1_000_000).toFixed(2)} MB · RRC {hoverPt.rrcConn} · PRB {hoverPt.prbPct ?? '—'}% · Avail {hoverPt.availSec}s
                  </>
                ) : (
                  <><strong>Slot {hoverPt.slot} ({formatUtcOrIst(hoverPt.tsUtc, tz)}):</strong> Missing / no reading</>
                )
              ) : (
                <span className="muted">Hover over any chart below to scrub across all 576 intervals.</span>
              )}
            </div>

            <SeriesChart
              title="Traffic Volume per 5-min Interval (MB)"
              series={data.series}
              getValue={(p) => (p.trafficBytes !== null ? p.trafficBytes / 1_000_000 : null)}
              color="#0f766e"
              unit="MB"
              hoverSlot={hoverSlot}
              onHoverSlot={setHoverSlot}
            />
            <SeriesChart
              title="RRC Connected Users"
              series={data.series}
              getValue={(p) => p.rrcConn}
              color="#7c3aed"
              unit="users"
              hoverSlot={hoverSlot}
              onHoverSlot={setHoverSlot}
            />
            <SeriesChart
              title="Normalized PRB Utilisation (%)"
              series={data.series}
              getValue={(p) => p.prbPct}
              color="#0284c7"
              unit="%"
              maxOverride={100}
              hoverSlot={hoverSlot}
              onHoverSlot={setHoverSlot}
            />
            <SeriesChart
              title="Availability (seconds per 300s interval)"
              series={data.series}
              getValue={(p) => p.availSec}
              color="#d97706"
              unit="s"
              maxOverride={300}
              hoverSlot={hoverSlot}
              onHoverSlot={setHoverSlot}
            />

            {data.relatedIncidents.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>Related Incidents ({data.relatedIncidents.length})</div>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                  {data.relatedIncidents.map((inc) => (
                    <li key={inc.id} className="mono">
                      {inc.id} [{inc.classification.toUpperCase()}] {formatUtcOrIst(inc.startUtc, tz)} → {formatUtcOrIst(inc.endUtc, tz)} ({inc.durationMinutes}m)
                      {inc.maintenanceTicket ? ` · ${inc.maintenanceTicket}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
