import React, { useMemo, useState } from 'react';
import { formatUtcOrIst } from '../utils/time.js';

function formatDuration(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function SleepingView({ sleepingData, filters, tz = 'UTC', onSelectCell }) {
  const [tierFilter, setTierFilter] = useState('ALL');
  const [localSearch, setLocalSearch] = useState('');

  const suspects = sleepingData?.suspects || [];
  const allCandidates = sleepingData?.topCandidates || [];
  const watchlist = allCandidates.filter((c) => !c.isSleeping);

  const filteredCandidates = useMemo(() => {
    const q = (localSearch || filters?.search || '').trim().toUpperCase();
    const site = filters?.site || 'ALL';
    const vendor = filters?.vendor || 'ALL';
    const cluster = filters?.cluster || 'ALL';

    return allCandidates.filter((c) => {
      if (tierFilter === 'HIGH' && !c.isSleeping) return false;
      if (tierFilter === 'WATCHLIST' && c.isSleeping) return false;
      if (site !== 'ALL' && c.site_id !== site) return false;
      if (vendor !== 'ALL' && c.vendor !== vendor) return false;
      if (cluster !== 'ALL' && c.cluster !== cluster) return false;
      if (q && !c.cell_id.includes(q) && !c.site_id.includes(q)) return false;
      return true;
    });
  }, [allCandidates, tierFilter, localSearch, filters]);

  if (!sleepingData) return <div className="card">Loading sleeping-cell analysis...</div>;

  return (
    <div>
      <div className="page-intro">
        <h1>Sleeping cells</h1>
        <p>
          Cells whose cumulative counter froze on Day 2 while they still reported availability (avail_sec &gt; 0), compared against the exact same time of day on Day 1.
        </p>
      </div>

      <div className="sleeping-3col">
        <div className="card">
          <div className="kpi-tile-label">High-confidence suspects</div>
          <div className="kpi-tile-val amber mono">{suspects.length}</div>
          <div className="kpi-tile-sub mono" style={{ marginTop: 6 }}>
            {suspects.map((s) => s.cell_id).join(', ') || 'None'}
          </div>
        </div>

        <div className="card">
          <div className="kpi-tile-label">Watchlist / quiet periods</div>
          <div className="kpi-tile-val mono">{watchlist.length}</div>
          <div className="kpi-tile-sub">Low Day-1 baseline (excluded normal quiet cells)</div>
        </div>

        <div className="card">
          <div className="kpi-tile-label">Candidate periods evaluated</div>
          <div className="kpi-tile-val mono">{allCandidates.length}</div>
          <div className="kpi-tile-sub">Click any row below for 48h evidence charts</div>
        </div>
      </div>

      <div className="criteria-box">
        <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>Detection criteria</div>
        <div className="muted" style={{ fontSize: 12 }}>
          A period is a contiguous Day-2 run with zero traffic delta, zero RRC users, and availability &gt; 0 (cell reporting on, not down or decommissioned).
        </div>

        <div className="criteria-grid">
          <div className="criteria-card">
            <div className="criteria-val mono">≥ 60 min</div>
            <div className="criteria-desc">Sustained silence (≥ 12 consecutive intervals)</div>
          </div>
          <div className="criteria-card">
            <div className="criteria-val mono">≥ 5 MB / slot</div>
            <div className="criteria-desc">Day-1 same-hour traffic rate per interval</div>
          </div>
          <div className="criteria-card">
            <div className="criteria-val mono">≥ 5.0 RRC</div>
            <div className="criteria-desc">Day-1 mean connected users at same hour</div>
          </div>
          <div className="criteria-card">
            <div className="criteria-val mono">≥ 6 slots</div>
            <div className="criteria-desc">Day-1 active baseline intervals required</div>
          </div>
          <div className="criteria-card">
            <div className="criteria-val mono">avail_sec &gt; 0</div>
            <div className="criteria-desc">Cell reports available (excludes outages)</div>
          </div>
          <div className="criteria-card">
            <div className="criteria-val mono">Before decomm</div>
            <div className="criteria-desc">Excludes intervals ≥ decommissioned_at</div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Candidates ({filteredCandidates.length})</h2>
            <p className="card-sub">Click any row for 48h traffic, counter, RRC, and availability evidence.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="search-box">
              <input
                type="text"
                placeholder="Search cell or site..."
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
              />
            </div>
            <select className="filter-select" value={tierFilter} onChange={(e) => setTierFilter(e.target.value)}>
              <option value="ALL">Tier: All</option>
              <option value="HIGH">High confidence ({suspects.length})</option>
              <option value="WATCHLIST">Quiet watchlist ({watchlist.length})</option>
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Cell</th>
                <th>Site</th>
                <th>Vendor</th>
                <th>Frozen from ({tz})</th>
                <th>To ({tz})</th>
                <th>Frozen</th>
                <th>Day 1</th>
                <th>Day 2</th>
                <th>RRC D2 / D1</th>
                <th>Avail.</th>
                <th>Tier</th>
              </tr>
            </thead>
            <tbody>
              {filteredCandidates.map((c) => (
                <tr key={c.cell_id} className="clickable-row" onClick={() => onSelectCell(c.cell_id)}>
                  <td>
                    <button type="button" className="cell-link-btn mono" onClick={(e) => { e.stopPropagation(); onSelectCell(c.cell_id); }}>
                      {c.cell_id}
                    </button>
                  </td>
                  <td className="mono">{c.site_id}</td>
                  <td>{c.vendor}</td>
                  <td className="mono">{formatUtcOrIst(c.startUtc, tz)}</td>
                  <td className="mono">{formatUtcOrIst(c.endUtc, tz)}</td>
                  <td className="mono">{formatDuration(c.durationMinutes)}</td>
                  <td className="mono">
                    {c.day1TrafficMB >= 1000
                      ? `${(c.day1TrafficMB / 1000).toFixed(1)} GB`
                      : `${c.day1TrafficMB.toFixed(1)} MB`}
                  </td>
                  <td className="mono">{c.day2TrafficMB.toFixed(1)} MB</td>
                  <td className="mono">0.0 / {c.day1MeanRrc}</td>
                  <td className="mono">{Math.round(c.day2MeanAvailSec)} s</td>
                  <td>
                    <span className={`badge ${c.isSleeping ? 'badge-teal' : 'badge-muted'}`}>
                      {c.isSleeping ? 'High' : 'Watchlist'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
