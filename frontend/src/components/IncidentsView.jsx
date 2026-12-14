import React, { useMemo, useState } from 'react';

export default function IncidentsView({ incidentsData, maintenanceWindows, onSelectCell }) {
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showMaint, setShowMaint] = useState(false);

  const incidents = incidentsData?.incidents || [];

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return incidents.filter((inc) => {
      if (typeFilter === 'UNPLANNED' && inc.planned) return false;
      if (typeFilter === 'PLANNED' && !inc.planned) return false;
      if (vendorFilter !== 'ALL' && inc.vendor !== vendorFilter) return false;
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
  }, [incidents, typeFilter, vendorFilter, search]);

  const usedTickets = useMemo(() => {
    const s = new Set();
    incidents.forEach((i) => {
      if (i.maintenanceTicket) s.add(i.maintenanceTicket);
    });
    return s;
  }, [incidents]);

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2>Incidents Log ({filtered.length} shown)</h2>
          <p className="muted">
            {incidentsData?.minIncidentIntervals || 3}+ consecutive down intervals per cell (avail_sec = 0), merged across overlapping cells on the same site.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setShowMaint((v) => !v)}
        >
          {showMaint ? 'Hide Maintenance Windows' : `Show Approved Windows (${maintenanceWindows?.length || 0})`}
        </button>
      </div>

      {showMaint && maintenanceWindows && (
        <div className="subpanel">
          <h3>Approved Maintenance Windows (IST → UTC)</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Site</th>
                  <th>Activity</th>
                  <th>Window (IST)</th>
                  <th>Window (UTC)</th>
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
                      <td className="mono">{w.start_ist} – {w.end_ist}</td>
                      <td className="mono">{w.start_utc} – {w.end_utc}</td>
                      <td>
                        <span className={`badge ${matched ? 'badge-blue' : 'badge-muted'}`}>
                          {matched ? 'Outage Matched' : 'No Outage'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="filter-row">
        <div className="tab-group">
          <button
            type="button"
            className={`seg-btn ${typeFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setTypeFilter('ALL')}
          >
            All ({incidents.length})
          </button>
          <button
            type="button"
            className={`seg-btn ${typeFilter === 'UNPLANNED' ? 'active' : ''}`}
            onClick={() => setTypeFilter('UNPLANNED')}
          >
            Unplanned ({incidentsData?.unplannedCount || 0})
          </button>
          <button
            type="button"
            className={`seg-btn ${typeFilter === 'PLANNED' ? 'active' : ''}`}
            onClick={() => setTypeFilter('PLANNED')}
          >
            Planned ({incidentsData?.plannedCount || 0})
          </button>
        </div>

        <input
          type="text"
          className="input"
          placeholder="Filter by site, cell, or ticket..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select className="select" value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)}>
          <option value="ALL">All Vendors</option>
          <option value="ALPHA">ALPHA</option>
          <option value="BRAVO">BRAVO</option>
          <option value="CHARLIE">CHARLIE</option>
        </select>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Incident</th>
              <th>Type</th>
              <th>Site</th>
              <th>Cluster / Vendor</th>
              <th>Affected Cells</th>
              <th>Start (UTC)</th>
              <th>End (UTC)</th>
              <th>Duration</th>
              <th>Maintenance Ticket</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((inc) => (
              <tr key={inc.id}>
                <td className="mono">{inc.id}</td>
                <td>
                  <span className={`badge ${inc.planned ? 'badge-blue' : 'badge-red'}`}>
                    {inc.planned ? 'PLANNED' : 'UNPLANNED'}
                  </span>
                </td>
                <td className="mono">{inc.site_id}</td>
                <td>{inc.cluster} · {inc.vendor}</td>
                <td>
                  <div className="cell-chips">
                    {inc.cells.map((cid) => (
                      <button
                        key={cid}
                        type="button"
                        className="chip-btn"
                        onClick={() => onSelectCell(cid)}
                      >
                        {cid}
                      </button>
                    ))}
                  </div>
                </td>
                <td className="mono">{inc.startUtc}</td>
                <td className="mono">{inc.endUtc}</td>
                <td className="mono">{inc.durationMinutes}m ({inc.intervals} slots)</td>
                <td>
                  {inc.maintenanceTicket ? (
                    <span>
                      <strong className="mono">{inc.maintenanceTicket}</strong> · {inc.maintenanceActivity}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
