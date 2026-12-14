import React, { useEffect, useMemo, useRef, useState } from 'react';

const STATE_COLORS = {
  '0': '#0f6b58', // available (subtle teal so anomalies pop)
  '1': '#ef4444', // unplanned down
  '2': '#64748b', // missing
  '3': '#3b82f6', // planned down
  '4': '#a855f7', // sleeping
  '5': '#1e293b', // decommissioned
};

const LEGEND_COLORS = {
  '0': '#10b981',
  '1': '#ef4444',
  '2': '#64748b',
  '3': '#3b82f6',
  '4': '#a855f7',
  '5': '#334155',
};

const STATE_LABELS = {
  '0': 'Available',
  '1': 'Unplanned Down (avail_sec = 0)',
  '2': 'Missing Row (not down)',
  '3': 'Planned Maintenance Down',
  '4': 'Sleeping (avail > 0, zero traffic)',
  '5': 'Decommissioned',
};

const COL_WIDTH = 2;

export default function HeatmapView({ heatmap, onSelectCell }) {
  const canvasRef = useRef(null);
  const [search, setSearch] = useState('');
  const [clusterFilter, setClusterFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [focusFilter, setFocusFilter] = useState('ALL');
  const [anomaliesOnly, setAnomaliesOnly] = useState(false);
  const [detailedZoom, setDetailedZoom] = useState(false);
  const [hoverInfo, setHoverInfo] = useState(null);

  const clusters = useMemo(() => {
    if (!heatmap) return [];
    return Array.from(new Set(heatmap.cells.map((c) => c.cluster))).sort();
  }, [heatmap]);

  const filteredIndices = useMemo(() => {
    if (!heatmap) return [];
    const q = search.trim().toUpperCase();
    const indices = [];

    for (let i = 0; i < heatmap.cells.length; i++) {
      const c = heatmap.cells[i];
      const row = heatmap.rows[i];

      if (clusterFilter !== 'ALL' && c.cluster !== clusterFilter) continue;
      if (vendorFilter !== 'ALL' && c.vendor !== vendorFilter) continue;
      if (q && !c.cell_id.includes(q) && !c.site_id.includes(q)) continue;

      if (anomaliesOnly) {
        const hasAnomaly = row.includes('1') || row.includes('3') || c.isSleeping;
        if (!hasAnomaly) continue;
      }

      if (focusFilter === 'DOWN' && !row.includes('1') && !row.includes('3')) continue;
      if (focusFilter === 'UNPLANNED' && !row.includes('1')) continue;
      if (focusFilter === 'SLEEPING' && !c.isSleeping) continue;
      if (focusFilter === 'DECOMM' && c.status !== 'decommissioned') continue;
      if (focusFilter === 'MISSING' && !row.includes('2')) continue;

      indices.push(i);
    }
    return indices;
  }, [heatmap, search, clusterFilter, vendorFilter, focusFilter, anomaliesOnly]);

  const rowHeight = detailedZoom || filteredIndices.length <= 60 ? 16 : 4;
  const showIdRows = rowHeight >= 16;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !heatmap) return;

    const totalCols = heatmap.totalIntervals;
    const width = totalCols * COL_WIDTH;
    const height = Math.max(rowHeight, filteredIndices.length * rowHeight);
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#050a12';
    ctx.fillRect(0, 0, width, height);

    const barH = Math.max(1.5, rowHeight - (rowHeight >= 16 ? 3 : 0.6));
    const yPad = rowHeight >= 16 ? 1.5 : 0;

    for (let r = 0; r < filteredIndices.length; r++) {
      const cellIdx = filteredIndices[r];
      const rowStr = heatmap.rows[cellIdx];
      const y = r * rowHeight + yPad;

      let runStart = 0;
      let runChar = rowStr[0];
      for (let s = 1; s <= totalCols; s++) {
        const ch = s < totalCols ? rowStr[s] : null;
        if (ch !== runChar) {
          ctx.fillStyle = STATE_COLORS[runChar] || '#334155';
          ctx.fillRect(runStart * COL_WIDTH, y, (s - runStart) * COL_WIDTH, barH);
          runStart = s;
          runChar = ch;
        }
      }
    }

    // Subtle 6-hour telemetry gridlines
    ctx.fillStyle = 'rgba(56, 189, 248, 0.09)';
    for (let s = 72; s < totalCols; s += 72) {
      if (s === heatmap.day2StartSlot) continue;
      ctx.fillRect(s * COL_WIDTH, 0, 1, height);
    }

    // Day 2 divider beam at slot 288
    const day2X = heatmap.day2StartSlot * COL_WIDTH;
    ctx.fillStyle = 'rgba(125, 211, 252, 0.72)';
    ctx.fillRect(day2X, 0, 1.5, height);
  }, [heatmap, filteredIndices, rowHeight]);

  if (!heatmap) {
    return <div className="panel">Loading cell-time heatmap...</div>;
  }

  const feedStartMs = Date.parse(heatmap.feedStartUtc);

  function handleMouseMove(e) {
    const canvas = canvasRef.current;
    if (!canvas || filteredIndices.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    const slot = Math.min(heatmap.totalIntervals - 1, Math.max(0, Math.floor(x / COL_WIDTH)));
    const rowIdx = Math.min(filteredIndices.length - 1, Math.max(0, Math.floor(y / rowHeight)));
    const cellIdx = filteredIndices[rowIdx];
    const cell = heatmap.cells[cellIdx];
    const code = heatmap.rows[cellIdx][slot];
    const tsMs = feedStartMs + slot * 300_000;

    setHoverInfo({
      cell,
      slot,
      code,
      stateLabel: STATE_LABELS[code] || code,
      tsUtc: new Date(tsMs).toISOString().replace('.000Z', 'Z'),
      day: slot < heatmap.day2StartSlot ? 'Day 1' : 'Day 2',
    });
  }

  function handleClick(e) {
    const canvas = canvasRef.current;
    if (!canvas || filteredIndices.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const scaleY = canvas.height / rect.height;
    const y = (e.clientY - rect.top) * scaleY;
    const rowIdx = Math.min(filteredIndices.length - 1, Math.max(0, Math.floor(y / rowHeight)));
    const cell = heatmap.cells[filteredIndices[rowIdx]];
    if (cell) onSelectCell(cell.cell_id);
  }

  const hourMarkers = [0, 6, 12, 18, 24, 30, 36, 42, 48];

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2>Network Cell-Time Map ({filteredIndices.length} / {heatmap.cells.length} cells × 576 intervals)</h2>
          <p className="muted">
            Click any cell row to inspect 48h telemetry. Beam at slot 288 marks Day 2 (2026-12-08 00:00 UTC).
          </p>
        </div>

        <div className="toolbar-actions">
          <button
            type="button"
            className={`seg-btn ${detailedZoom ? 'active' : ''}`}
            onClick={() => setDetailedZoom((z) => !z)}
            title="Toggle between compact 480-cell overview and labeled 16px rows"
          >
            {detailedZoom ? 'Zoom: Detailed' : 'Zoom: Overview'}
          </button>

          <label className="toggle-pill">
            <input
              type="checkbox"
              checked={anomaliesOnly}
              onChange={(e) => setAnomaliesOnly(e.target.checked)}
              style={{ display: 'none' }}
            />
            <span className={`toggle-switch ${anomaliesOnly ? 'on' : ''}`}>
              <span className="toggle-knob" />
            </span>
            <span>Show Anomalies Only</span>
          </label>
        </div>
      </div>

      <div className="filter-row">
        <input
          type="text"
          className="input"
          placeholder="Search cell or site (e.g. MH1416)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="select" value={clusterFilter} onChange={(e) => setClusterFilter(e.target.value)}>
          <option value="ALL">All Clusters</option>
          {clusters.map((cl) => (
            <option key={cl} value={cl}>{cl}</option>
          ))}
        </select>
        <select className="select" value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)}>
          <option value="ALL">All Vendors</option>
          <option value="ALPHA">ALPHA</option>
          <option value="BRAVO">BRAVO</option>
          <option value="CHARLIE">CHARLIE</option>
        </select>
        <select className="select" value={focusFilter} onChange={(e) => setFocusFilter(e.target.value)}>
          <option value="ALL">All Cells</option>
          <option value="UNPLANNED">With Unplanned Outage</option>
          <option value="DOWN">With Any Down Interval</option>
          <option value="SLEEPING">Sleeping Suspects</option>
          <option value="DECOMM">Decommissioned</option>
          <option value="MISSING">With Missing Rows</option>
        </select>
      </div>

      <div className="hover-bar mono">
        {hoverInfo ? (
          <>
            <strong>{hoverInfo.cell.cell_id}</strong> ({hoverInfo.cell.cluster} · {hoverInfo.cell.vendor} · {hoverInfo.cell.band_mhz}MHz)
            {' | '}
            <span>{hoverInfo.day} · Slot {hoverInfo.slot} · {hoverInfo.tsUtc}</span>
            {' | '}
            <span style={{ color: LEGEND_COLORS[hoverInfo.code] }}>{hoverInfo.stateLabel}</span>
          </>
        ) : (
          <span className="muted">Hover over the telemetry matrix to inspect a cell &amp; 5-minute slot; click to open 48h charts.</span>
        )}
      </div>

      <div className="matrix-frame">
        <div className="matrix-head">
          <div className="matrix-head-cell">Cell ID</div>
          <div className="heatmap-axis">
            {hourMarkers.map((h) => (
              <span key={h} className="mono">{h === 24 ? 'Day 2 (24h)' : `${h}h`}</span>
            ))}
          </div>
        </div>

        <div className="matrix-scroll">
          <div className="cell-id-rail">
            {showIdRows ? (
              filteredIndices.map((idx) => {
                const c = heatmap.cells[idx];
                return (
                  <div
                    key={c.cell_id}
                    className="cell-id-row mono"
                    style={{ height: rowHeight }}
                    onClick={() => onSelectCell(c.cell_id)}
                    title={`${c.site_id} · ${c.vendor}`}
                  >
                    <span>{c.cell_id}</span>
                    {c.isSleeping && <span className="status-dot" style={{ backgroundColor: '#a855f7' }} />}
                  </div>
                );
              })
            ) : (
              <div className="cell-id-summary">
                <div className="mono" style={{ color: '#e2e8f0', marginBottom: 6 }}>
                  {filteredIndices.length} cells
                </div>
                <div>
                  Switch to <strong>Zoom: Detailed</strong> or enable <strong>Show Anomalies Only</strong> to list individual Cell IDs.
                </div>
              </div>
            )}
          </div>

          <div className="canvas-wrap">
            {filteredIndices.length === 0 ? (
              <div className="empty-state">No cells match the selected filters.</div>
            ) : (
              <canvas
                ref={canvasRef}
                className="heatmap-canvas"
                onMouseMove={handleMouseMove}
                onMouseLeave={() => setHoverInfo(null)}
                onClick={handleClick}
              />
            )}
          </div>
        </div>

        <div className="legend-bar">
          {Object.entries(LEGEND_COLORS).map(([code, color]) => (
            <span key={code} className="legend-item">
              <span className="swatch" style={{ backgroundColor: color }} />
              {STATE_LABELS[code].split(' (')[0]}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
