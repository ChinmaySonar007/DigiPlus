import React from 'react';

function RingGauge({ percent, color, alertIcon = false }) {
  const r = 17;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, percent));
  const offset = circ - (clamped / 100) * circ;

  return (
    <svg viewBox="0 0 44 44" className="kpi-ring" aria-hidden="true">
      <circle
        cx="22"
        cy="22"
        r={r}
        fill="none"
        stroke="rgba(148, 163, 184, 0.16)"
        strokeWidth="4"
      />
      <circle
        cx="22"
        cy="22"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform="rotate(-90 22 22)"
      />
      {alertIcon && (
        <text
          x="22"
          y="26"
          textAnchor="middle"
          fontSize="14"
          fontWeight="700"
          fill={color}
        >
          !
        </text>
      )}
    </svg>
  );
}

export default function SummaryCards({ summary, onSelectCell }) {
  if (!summary) return null;
  const { answers, baselineAnswers, lateIngest, minIncidentIntervals, counts } = summary;
  const sleepingIds = answers.A5_sleeping_cells
    ? answers.A5_sleeping_cells.split(',').filter(Boolean)
    : [];
  const base = baselineAnswers || answers;

  const totalSlots = counts.totalCells * counts.totalIntervals;
  const coveragePct = totalSlots > 0 ? (counts.cleanReadings / totalSlots) * 100 : 0;
  const prbPct = Number(answers.A4_mean_prb_pct) || 0;
  const unplannedCount = lateIngest?.applied
    ? answers.A7_unplanned_incidents
    : answers.A3_unplanned_incidents;

  return (
    <section className="summary-section">
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-card-row">
            <div className="kpi-main">
              <div className="kpi-label">A1 · Clean Readings</div>
              <div className="kpi-value mono">{base.A1_clean_readings.toLocaleString()}</div>
              <div className="kpi-sub">
                {lateIngest?.applied
                  ? `Post-late: ${counts.cleanReadings.toLocaleString()} (+${lateIngest.gapsFilled} gaps)`
                  : `${counts.rawRowsRead.toLocaleString()} raw · ${counts.duplicatesRemoved.toLocaleString()} dupes`}
              </div>
            </div>
            <RingGauge percent={coveragePct} color="#2dd4bf" />
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-card-row">
            <div className="kpi-main">
              <div className="kpi-label">
                {lateIngest?.applied ? 'A6 · Total Traffic' : 'A2 · Total Traffic'}
              </div>
              <div className="kpi-value mono">
                {Number(lateIngest?.applied ? answers.A6_total_traffic_gb : answers.A2_total_traffic_gb).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className="unit"> GB</span>
              </div>
              <div className="kpi-sub">
                {lateIngest?.applied
                  ? `Baseline A2: ${base.A2_total_traffic_gb} GB · ${counts.counterRestarts} restarts`
                  : `${counts.counterRestarts} restarts · 1 GB = 10⁹ B`}
              </div>
            </div>
            <RingGauge percent={78} color="#818cf8" />
          </div>
        </div>

        <div className="kpi-card kpi-alert">
          <div className="kpi-card-row">
            <div className="kpi-main">
              <div className="kpi-label">
                {lateIngest?.applied ? 'A7 · Unplanned Incidents' : 'A3 · Unplanned Incidents'}
              </div>
              <div className="kpi-value mono">{unplannedCount}</div>
              <div className="kpi-sub">
                {lateIngest?.applied
                  ? `A3 (2+): ${base.A3_unplanned_incidents} · ${counts.plannedIncidents} planned · ≥${minIncidentIntervals} slots`
                  : `${counts.plannedIncidents} planned · ${counts.shortDownIntervalsExcluded} short slots`}
              </div>
            </div>
            <RingGauge percent={68} color="#f97316" alertIcon />
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-card-row">
            <div className="kpi-main">
              <div className="kpi-label">A4 · Mean PRB Util</div>
              <div className="kpi-value mono">
                {answers.A4_mean_prb_pct}<span className="unit">%</span>
              </div>
              <div className="kpi-sub">
                {counts.emptyPrbCount.toLocaleString()} empty excluded · CHARLIE ×100
              </div>
            </div>
            <RingGauge percent={prbPct} color="#38bdf8" />
          </div>
        </div>

        <div className="kpi-card kpi-purple">
          <div className="kpi-card-row">
            <div className="kpi-main">
              <div className="kpi-label">A5 · Sleeping Cells</div>
              <div className="kpi-value mono">{sleepingIds.length}</div>
            </div>
            <RingGauge percent={sleepingIds.length > 0 ? 25 : 0} color="#a855f7" />
          </div>
          <div className="kpi-chips">
            {sleepingIds.length === 0 ? (
              <span className="muted">None detected</span>
            ) : (
              sleepingIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="chip-btn"
                  onClick={() => onSelectCell(id)}
                  title="Inspect cell telemetry"
                >
                  {id}
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {lateIngest?.applied && (
        <div className="hud-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="badge badge-blue">CHANGE REQUEST APPLIED</span>
            <span className="mono">
              {lateIngest.file}: {lateIngest.rowsRead} rows streamed ({lateIngest.gapsFilled} gaps filled, {lateIngest.readingsReplaced} R1 replaced, reReadFullFeed={String(lateIngest.reReadFullFeed)}) · Incident rule ≥ {minIncidentIntervals} consecutive down intervals
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
