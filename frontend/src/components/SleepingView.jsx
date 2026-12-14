import React, { useState } from 'react';

function HourlyComparisonChart({ hourlyProfile, startUtc, endUtc }) {
  if (!hourlyProfile || hourlyProfile.length === 0) return null;

  const maxTraffic = Math.max(
    1,
    ...hourlyProfile.map((h) => Math.max(h.day1TrafficMB, h.day2TrafficMB))
  );

  const startHour = Number(startUtc.slice(11, 13));
  const endHour = Number(endUtc.slice(11, 13));

  const w = 520;
  const h = 110;
  const barGroupW = w / 24;

  return (
    <div className="mini-chart">
      <div className="mini-chart-header">
        <span>24h Traffic Profile (MB/hr): Day 1 baseline vs Day 2</span>
        <span className="mini-legend">
          <span className="dot dot-d1" /> Day 1
          <span className="dot dot-d2" /> Day 2
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h + 18}`} className="svg-chart">
        {hourlyProfile.map((pt, idx) => {
          const inWindow = idx >= startHour && idx <= endHour;
          const x = idx * barGroupW;
          const h1 = (pt.day1TrafficMB / maxTraffic) * h;
          const h2 = (pt.day2TrafficMB / maxTraffic) * h;

          return (
            <g key={pt.hourUtc}>
              {inWindow && (
                <rect
                  x={x}
                  y={0}
                  width={barGroupW}
                  height={h}
                  fill="rgba(168, 85, 247, 0.14)"
                />
              )}
              <rect
                x={x + 2}
                y={h - h1}
                width={barGroupW * 0.38}
                height={h1}
                fill="#38bdf8"
                rx="1"
              />
              <rect
                x={x + barGroupW * 0.45}
                y={h - h2}
                width={barGroupW * 0.38}
                height={h2}
                fill="#a855f7"
                rx="1"
              />
              {idx % 3 === 0 && (
                <text
                  x={x + 2}
                  y={h + 13}
                  fontSize="9"
                  fill="#94a3b8"
                  fontFamily="monospace"
                >
                  {String(idx).padStart(2, '0')}h
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function SleepingView({ sleepingData, onSelectCell }) {
  const [showControl, setShowControl] = useState(false);

  if (!sleepingData) return <div className="panel">Loading sleeping-cell analysis...</div>;

  const suspects = sleepingData.suspects || [];
  const controls = (sleepingData.topCandidates || []).filter((c) => !c.isSleeping);

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h2>Sleeping-Cell Suspects ({suspects.length})</h2>
          <p className="muted">
            Day-2 intervals where the cell reports available (avail_sec &gt; 0) with zero traffic &amp; zero RRC users, compared against its own Day-1 activity at the exact same time of day.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setShowControl((v) => !v)}
        >
          {showControl ? 'Hide Normal Night-Quiet Cells' : `Compare Normal Quiet Cells (${controls.length})`}
        </button>
      </div>

      <div className="suspect-grid">
        {suspects.map((s) => (
          <div key={s.cell_id} className="suspect-card">
            <div className="suspect-top">
              <div>
                <button
                  type="button"
                  className="cell-title-btn mono"
                  onClick={() => onSelectCell(s.cell_id)}
                >
                  {s.cell_id}
                </button>
                <div className="muted">
                  {s.site_id} · {s.cluster} · {s.vendor} · {s.band_mhz} MHz
                </div>
              </div>
              <span className="badge badge-purple">SLEEPING · {s.durationMinutes} min</span>
            </div>

            <div className="window-box mono">
              <div><strong>Window (UTC):</strong> {s.startUtc} → {s.endUtc} ({s.intervals} intervals)</div>
              <div><strong>Window (IST):</strong> {s.startIst} → {s.endIst}</div>
            </div>

            <div className="evidence-compare">
              <div className="ev-col">
                <div className="ev-heading">Day 1 Same Time-of-Day</div>
                <div className="ev-stat"><span>Traffic</span><strong className="mono">{s.day1TrafficMB.toLocaleString()} MB</strong></div>
                <div className="ev-stat"><span>Mean RRC Users</span><strong className="mono">{s.day1MeanRrc}</strong></div>
                <div className="ev-stat"><span>Mean PRB</span><strong className="mono">{s.day1MeanPrb}%</strong></div>
                <div className="ev-stat"><span>Mean Call Attempts</span><strong className="mono">{s.day1MeanAttempts}</strong></div>
              </div>
              <div className="ev-col ev-col-sleep">
                <div className="ev-heading">Day 2 During Sleep Window</div>
                <div className="ev-stat"><span>Traffic</span><strong className="mono">{s.day2TrafficMB} MB</strong></div>
                <div className="ev-stat"><span>Mean RRC Users</span><strong className="mono">{s.day2MeanRrc}</strong></div>
                <div className="ev-stat"><span>Mean PRB</span><strong className="mono">{s.day2MeanPrb}%</strong></div>
                <div className="ev-stat"><span>Mean avail_sec</span><strong className="mono">{s.day2MeanAvailSec} / 300s</strong></div>
              </div>
            </div>

            <HourlyComparisonChart
              hourlyProfile={s.hourlyProfile}
              startUtc={s.startUtc}
              endUtc={s.endUtc}
            />
          </div>
        ))}
      </div>

      {showControl && (
        <div className="subpanel">
          <h3>Normal Quiet-at-Night Cells Excluded (Control Comparison)</h3>
          <p className="muted">
            These cells also had zero traffic during part of Day 2, but their Day-1 baseline at the same hour had near-zero RRC users (&lt; 5) and low traffic (&lt; 5 MB/slot).
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Cell</th>
                  <th>Vendor</th>
                  <th>Day-2 Window (UTC)</th>
                  <th>Duration</th>
                  <th>Day-1 Mean RRC</th>
                  <th>Day-1 Traffic</th>
                  <th>Day-2 Traffic</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {controls.map((c) => (
                  <tr key={c.cell_id}>
                    <td>
                      <button type="button" className="chip-btn" onClick={() => onSelectCell(c.cell_id)}>
                        {c.cell_id}
                      </button>
                    </td>
                    <td>{c.vendor}</td>
                    <td className="mono">{c.startUtc} → {c.endUtc}</td>
                    <td className="mono">{c.durationMinutes}m</td>
                    <td className="mono">{c.day1MeanRrc}</td>
                    <td className="mono">{c.day1TrafficMB} MB</td>
                    <td className="mono">{c.day2TrafficMB} MB</td>
                    <td><span className="badge badge-muted">Normal Quiet</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
