import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatSlotLabel, formatUtcOrIst } from '../utils/time.js';

const STATE_COLORS = {
  '0': '#1f8a7a', // available
  '6': '#d97706', // partially available
  '1': '#dc2626', // down (unplanned)
  '3': '#2563eb', // planned down
  '4': '#7c3aed', // sleeping
  '2': '#cbd5e1', // missing
  '5': '#1e293b', // decommissioned
};

const STATE_LABELS = {
  '0': 'Available (300s)',
  '6': 'Partially available (1–299s)',
  '1': 'Down (avail_sec = 0)',
  '3': 'Planned maintenance down',
  '4': 'Sleeping (avail > 0, zero traffic)',
  '2': 'Missing row (not down)',
  '5': 'Decommissioned',
};

const COL_WIDTH = 2;

export default function HeatmapView({
  heatmap,
  incidentsData,
  maintenanceWindows,
  filters,
  tz = 'UTC',
  onSelectCell,
  previewMode = false,
  onOpenFullView,
}) {
  const canvasRef = useRef(null);
  const [range, setRange] = useState('48h'); // '48h' | 'day1' | 'day2'
  const [zoom, setZoom] = useState(previewMode ? 1 : 2); // 1 | 2 | 4 | 8 (maps to rowHeight)
  const [showMaint, setShowMaint] = useState(true);
  const [showIncidents, setShowIncidents] = useState(true);
  const [showSleeping, setShowSleeping] = useState(true);
  const [hoverInfo, setHoverInfo] = useState(null);

  const filteredIndices = useMemo(() => {
    if (!heatmap) return [];
    const q = (filters?.search || '').trim().toUpperCase();
    const site = filters?.site || 'ALL';
    const vendor = filters?.vendor || 'ALL';
    const cluster = filters?.cluster || 'ALL';

    const list = [];
    for (let i = 0; i < heatmap.cells.length; i++) {
      const c = heatmap.cells[i];
      if (site !== 'ALL' && c.site_id !== site) continue;
      if (vendor !== 'ALL' && c.vendor !== vendor) continue;
      if (cluster !== 'ALL' && c.cluster !== cluster) continue;
      if (q && !c.cell_id.includes(q) && !c.site_id.includes(q)) continue;
      list.push(i);
    }
    return list;
  }, [heatmap, filters]);

  // Build quick lookup overlays (maintenance windows per site, incident boxes)
  const maintOverlayBySite = useMemo(() => {
    const map = new Map();
    if (!maintenanceWindows) return map;
    const feedStartMs = Date.UTC(2026, 11, 7, 0, 0, 0);
    for (const w of maintenanceWindows) {
      const s0 = Math.max(0, Math.floor((w.start_utc_ms - feedStartMs) / 300_000));
      const s1 = Math.min(575, Math.ceil((w.end_utc_ms - feedStartMs) / 300_000) - 1);
      if (!map.has(w.site_id)) map.set(w.site_id, []);
      map.get(w.site_id).push([s0, s1]);
    }
    return map;
  }, [maintenanceWindows]);

  const startSlot = range === 'day2' ? 288 : 0;
  const endSlot = range === 'day1' ? 288 : 576;
  const visibleSlots = endSlot - startSlot;
  const baseRowHeight = zoom === 1 ? 2 : zoom === 2 ? 3 : zoom === 4 ? 7 : 15;
  const autoZoomRowHeight =
    filteredIndices.length > 0 && filteredIndices.length <= 6
      ? previewMode
        ? 24
        : 32
      : filteredIndices.length > 6 && filteredIndices.length <= 24
      ? 16
      : filteredIndices.length > 24 && filteredIndices.length <= 60
      ? 9
      : baseRowHeight;
  const rowHeight = Math.max(baseRowHeight, autoZoomRowHeight);
  const showCellIds = rowHeight >= 14 || (!previewMode && (zoom === 8 || filteredIndices.length <= 45));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !heatmap) return;

    const width = visibleSlots * COL_WIDTH;
    const height = Math.max(rowHeight, filteredIndices.length * rowHeight);
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const barH = rowHeight >= 20 ? rowHeight - 5 : rowHeight >= 7 ? rowHeight - 1.5 : Math.max(1.2, rowHeight - 0.35);
    const barYOffset = rowHeight >= 20 ? 2.5 : 0;

    for (let r = 0; r < filteredIndices.length; r++) {
      const cellIdx = filteredIndices[r];
      const cell = heatmap.cells[cellIdx];
      const rowStr = heatmap.rows[cellIdx];
      const y = r * rowHeight + barYOffset;

      let runStart = startSlot;
      let runChar = rowStr[startSlot];
      for (let s = startSlot + 1; s <= endSlot; s++) {
        const ch = s < endSlot ? rowStr[s] : null;
        if (ch !== runChar) {
          let fill = STATE_COLORS[runChar] || '#1f8a7a';
          if (runChar === '4' && !showSleeping) fill = STATE_COLORS['0'];
          ctx.fillStyle = fill;
          ctx.fillRect((runStart - startSlot) * COL_WIDTH, y, (s - runStart) * COL_WIDTH, barH);
          runStart = s;
          runChar = ch;
        }
      }

      if (showMaint) {
        const wins = maintOverlayBySite.get(cell.site_id);
        if (wins) {
          ctx.fillStyle = 'rgba(37, 99, 235, 0.25)';
          for (const [w0, w1] of wins) {
            const c0 = Math.max(startSlot, w0);
            const c1 = Math.min(endSlot - 1, w1);
            if (c1 >= c0) {
              ctx.fillRect((c0 - startSlot) * COL_WIDTH, y, (c1 - c0 + 1) * COL_WIDTH, barH);
            }
          }
        }
      }
    }

    // Highlight incident runs with dark crisp frame
    if (showIncidents && incidentsData?.incidents) {
      const rowLookup = new Map();
      filteredIndices.forEach((cIdx, r) => rowLookup.set(heatmap.cells[cIdx].cell_id, r));
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      for (const inc of incidentsData.incidents) {
        for (const co of inc.cellOutages || []) {
          const r = rowLookup.get(co.cell_id);
          if (r === undefined) continue;
          const c0 = Math.max(startSlot, co.startSlot);
          const c1 = Math.min(endSlot - 1, co.endSlot);
          if (c1 >= c0) {
            ctx.strokeRect(
              (c0 - startSlot) * COL_WIDTH + 0.5,
              r * rowHeight + barYOffset + 0.5,
              Math.max(2, (c1 - c0 + 1) * COL_WIDTH - 1),
              Math.max(2, barH - 1)
            );
          }
        }
      }
    }

    // Day 2 divider line
    if (range === '48h') {
      const day2X = (288 - startSlot) * COL_WIDTH;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(day2X, 0, 1.5, height);
    }
  }, [
    heatmap,
    filteredIndices,
    startSlot,
    endSlot,
    visibleSlots,
    rowHeight,
    showMaint,
    showIncidents,
    showSleeping,
    incidentsData,
    maintOverlayBySite,
    range,
  ]);

  if (!heatmap) {
    return <div className="card">Loading network heatmap...</div>;
  }

  function handleMouseMove(e) {
    const canvas = canvasRef.current;
    if (!canvas || filteredIndices.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    const slotOffset = Math.min(visibleSlots - 1, Math.max(0, Math.floor(x / COL_WIDTH)));
    const slot = startSlot + slotOffset;
    const rowIdx = Math.min(filteredIndices.length - 1, Math.max(0, Math.floor(y / rowHeight)));
    const cellIdx = filteredIndices[rowIdx];
    const cell = heatmap.cells[cellIdx];
    const code = heatmap.rows[cellIdx][slot];

    setHoverInfo({
      cell,
      slot,
      code,
      stateLabel: STATE_LABELS[code] || code,
      tsFormatted: formatUtcOrIst(
        new Date(Date.UTC(2026, 11, 7, 0, 0, 0) + slot * 300_000).toISOString(),
        tz
      ),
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

  const tickSlots =
    range === '48h'
      ? [0, 72, 144, 216, 288, 360, 432, 504]
      : range === 'day1'
      ? [0, 72, 144, 216]
      : [288, 360, 432, 504];

  return (
    <div className="card">
      {!previewMode ? (
        <>
          <div className="heatmap-toolbar">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <div className="seg-pill-group">
                <button type="button" className={`seg-pill ${range === '48h' ? 'active' : ''}`} onClick={() => setRange('48h')}>48h</button>
                <button type="button" className={`seg-pill ${range === 'day1' ? 'active' : ''}`} onClick={() => setRange('day1')}>Day 1</button>
                <button type="button" className={`seg-pill ${range === 'day2' ? 'active' : ''}`} onClick={() => setRange('day2')}>Day 2</button>
              </div>

              <div className="seg-pill-group">
                {[1, 2, 4, 8].map((z) => (
                  <button key={z} type="button" className={`seg-pill ${zoom === z ? 'active' : ''}`} onClick={() => setZoom(z)}>
                    {z}×
                  </button>
                ))}
              </div>

              <button type="button" className={`chip-toggle ${showMaint ? 'active' : ''}`} onClick={() => setShowMaint((v) => !v)}>
                Maintenance
              </button>
              <button type="button" className={`chip-toggle ${showIncidents ? 'active' : ''}`} onClick={() => setShowIncidents((v) => !v)}>
                Incidents
              </button>
              <button type="button" className={`chip-toggle ${showSleeping ? 'active' : ''}`} onClick={() => setShowSleeping((v) => !v)}>
                Sleeping
              </button>
            </div>

            <div className="muted mono" style={{ fontSize: 12 }}>
              {filteredIndices.length} cells · {formatUtcOrIst('2026-12-07T00:00:00Z', tz)} → {formatUtcOrIst('2026-12-09T00:00:00Z', tz)}
            </div>
          </div>
        </>
      ) : (
        <div className="card-header">
          <div>
            <h2 className="card-title">Network heatmap</h2>
            <p className="card-sub">
              {filteredIndices.length} of {heatmap.cells.length} cells · 576 five-minute intervals · click a row to investigate
            </p>
          </div>
          {onOpenFullView && (
            <button type="button" className="btn-outline" onClick={onOpenFullView}>
              Open full view
            </button>
          )}
        </div>
      )}

      <div className="heatmap-legend">
        <span className="legend-item"><span className="swatch" style={{ background: STATE_COLORS['2'] }} /> Missing</span>
        <span className="legend-item"><span className="swatch" style={{ background: STATE_COLORS['0'] }} /> Available</span>
        <span className="legend-item"><span className="swatch" style={{ background: STATE_COLORS['6'] }} /> Partially available</span>
        <span className="legend-item"><span className="swatch" style={{ background: STATE_COLORS['1'] }} /> Down</span>
        <span className="legend-item"><span className="swatch" style={{ background: STATE_COLORS['5'] }} /> Decommissioned</span>
        <span className="legend-item"><span className="swatch" style={{ background: STATE_COLORS['4'] }} /> Sleeping</span>
        <span className="legend-item"><span className="swatch" style={{ background: 'rgba(37,99,235,0.35)', border: '1px solid #2563eb' }} /> Maintenance window</span>
      </div>

      <div className="heatmap-box">
        <div className={`heatmap-time-axis ${showCellIds ? 'with-ids' : ''}`}>
          <div style={{ padding: '5px 8px', borderRight: '1px solid #e2e8f0', fontWeight: 600 }}>
            {showCellIds ? 'Cell ID' : 'Row'}
          </div>
          <div className="axis-ticks mono">
            {tickSlots.map((s) => (
              <span key={s} style={{ fontWeight: s === 288 ? 700 : 400, color: s === 288 ? '#0f172a' : undefined }}>
                {formatSlotLabel(s, tz, true)}
              </span>
            ))}
          </div>
        </div>

        <div className={`heatmap-scroll-wrap ${showCellIds ? 'with-ids' : ''} ${previewMode ? 'preview' : ''}`}>
          <div className="row-label-col mono">
            {showCellIds ? (
              filteredIndices.map((idx) => {
                const c = heatmap.cells[idx];
                return (
                  <div
                    key={c.cell_id}
                    className="row-label-item"
                    style={{ height: rowHeight }}
                    onClick={() => onSelectCell(c.cell_id)}
                  >
                    <span>{c.cell_id}</span>
                  </div>
                );
              })
            ) : (
              filteredIndices.map((_, r) =>
                r % 50 === 0 ? (
                  <div key={r} style={{ height: rowHeight * 50, padding: '2px 8px', borderBottom: '1px solid #eef2f6' }}>
                    {r + 1}
                  </div>
                ) : null
              )
            )}
          </div>

          <div>
            {filteredIndices.length === 0 ? (
              <div className="empty-state">No cells match the current header filters.</div>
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
      </div>

      <div className="hover-strip mono">
        {hoverInfo ? (
          <>
            <strong>{hoverInfo.cell.cell_id}</strong> ({hoverInfo.cell.site_id} · {hoverInfo.cell.cluster} · {hoverInfo.cell.vendor})
            {' | '}
            Slot {hoverInfo.slot} ({hoverInfo.tsFormatted})
            {' | '}
            <strong style={{ color: STATE_COLORS[hoverInfo.code] }}>{hoverInfo.stateLabel}</strong>
          </>
        ) : (
          <span className="muted">Hover over any interval for details; click a row to open the Cell Investigation Modal.</span>
        )}
      </div>
    </div>
  );
}
