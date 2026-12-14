import React, { useEffect, useState } from 'react';
import { getCellDetail } from '../api.js';

function SeriesChart({ title, series, getValue, color, unit, maxOverride }) {
  const values = series.map((pt) => (pt.present ? getValue(pt) : null));
  const numericVals = values.filter((v) => v !== null && Number.isFinite(v));
  const maxVal = maxOverride ?? Math.max(1, ...numericVals);

  const w = 720;
  const h = 90;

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

  return (
    <div className="detail-chart">
      <div className="detail-chart-title">
        <span>{title}</span>
        <span className="mono muted">max: {maxVal.toFixed(1)} {unit}</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="svg-detail">
        <line x1={w / 2} y1={0} x2={w / 2} y2={h} stroke="rgba(148,163,184,0.35)" strokeDasharray="3,3" />
        <path d={pathD} fill="none" stroke={color} strokeWidth="1.5" />
      </svg>
    </div>
  );
}

export default function CellDetailModal({ cellId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!cellId) return;
    let cancelled = false;
    setData(null);
    setError(null);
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="mono">{cellId}</h2>
            {data && (
              <p className="muted">
                Site {data.cell.site_id} · {data.cell.cluster} · {data.cell.vendor} · {data.cell.band_mhz} MHz · Status: {data.cell.status}
                {data.cell.decommissioned_at ? ` (${data.cell.decommissioned_at})` : ''}
              </p>
            )}
          </div>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}
        {!data && !error && <div className="muted">Loading 48h telemetry for {cellId}...</div>}

        {data && (
          <div className="modal-body">
            <div className="modal-stats">
              <div><span>Clean Readings</span><strong className="mono">{data.cell.cleanReadings} / 576</strong></div>
              <div><span>48h Traffic</span><strong className="mono">{data.cell.totalTrafficGB} GB</strong></div>
              <div><span>Restarts</span><strong className="mono">{data.cell.restarts}</strong></div>
              <div><span>Mean PRB</span><strong className="mono">{data.cell.meanPrbPct ?? '—'}%</strong></div>
              <div><span>Down Slots</span><strong className="mono">{data.cell.downIntervals}</strong></div>
            </div>

            <SeriesChart
              title="Traffic Volume per 5-min Interval (MB)"
              series={data.series}
              getValue={(p) => (p.trafficBytes !== null ? p.trafficBytes / 1_000_000 : null)}
              color="#38bdf8"
              unit="MB"
            />
            <SeriesChart
              title="RRC Connected Users"
              series={data.series}
              getValue={(p) => p.rrcConn}
              color="#a855f7"
              unit="users"
            />
            <SeriesChart
              title="Normalized PRB Utilisation (%)"
              series={data.series}
              getValue={(p) => p.prbPct}
              color="#10b981"
              unit="%"
              maxOverride={100}
            />
            <SeriesChart
              title="Availability (seconds per 300s interval)"
              series={data.series}
              getValue={(p) => p.availSec}
              color="#f59e0b"
              unit="s"
              maxOverride={300}
            />

            {data.relatedIncidents.length > 0 && (
              <div className="subpanel">
                <h3>Related Incidents ({data.relatedIncidents.length})</h3>
                <ul className="plain-list">
                  {data.relatedIncidents.map((inc) => (
                    <li key={inc.id} className="mono">
                      {inc.id} [{inc.classification.toUpperCase()}] {inc.startUtc} → {inc.endUtc} ({inc.durationMinutes}m)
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
