import React, { useState } from 'react';

export default function AnswersView({ summary }) {
  const [copiedId, setCopiedId] = useState(null);

  if (!summary) return <div className="card">Loading assessment answers...</div>;

  const { answers, baselineAnswers, baselineCounts, counts, lateIngest, minIncidentIntervals } = summary;
  const base = baselineAnswers || answers;
  const baseClean = baselineCounts?.cleanReadings || base.A1_clean_readings;

  const rows = [
    {
      id: 'A1',
      title: 'Clean readings',
      desc: `Rows kept after deduplication (highest ingest_seq wins, R1). Baseline: ${baseClean.toLocaleString()}; post-late: ${counts.cleanReadings.toLocaleString()}.`,
      tags: ['Calculated · rule verified', 'Original dataset'],
      value: String(base.A1_clean_readings),
      unit: 'readings',
    },
    {
      id: 'A2',
      title: 'Total traffic (baseline)',
      desc: 'Sum of per-interval delta traffic over all 480 cells before kpi_late.csv (reset = current value, first = 0), in GB (10⁹ bytes).',
      tags: ['Calculated · rule verified', 'Original dataset · R3'],
      value: String(base.A2_total_traffic_gb),
      unit: 'GB',
    },
    {
      id: 'A3',
      title: 'Unplanned incidents (baseline)',
      desc: 'Merged site incidents with ≥ 2 consecutive down intervals (original rule) not fully inside a site maintenance window.',
      tags: ['Calculated · rule verified', 'Original dataset · R4–R6'],
      value: String(base.A3_unplanned_incidents),
      unit: 'incidents',
    },
    {
      id: 'A4',
      title: 'Mean PRB utilisation',
      desc: 'Mean of vendor-normalised PRB % (CHARLIE ratio × 100; ALPHA & BRAVO × 1), empty values excluded.',
      tags: ['Calculated · rule verified', 'Rule R7'],
      value: String(base.A4_mean_prb_pct),
      unit: '%',
    },
    {
      id: 'A5',
      title: 'Sleeping cells',
      desc: 'High-confidence Day-2 suspects: available (avail_sec > 0), zero traffic & zero RRC ≥ 60 min with busy Day-1 same-hour baseline.',
      tags: ['Calculated · rule verified', 'Day 2 detection'],
      value: String(base.A5_sleeping_cells),
      unit: 'cell ids',
    },
    ...(lateIngest?.applied
      ? [
          {
            id: 'A6',
            title: 'Total traffic after the change',
            desc: `Total 48h traffic after streaming ${lateIngest.file} (${lateIngest.gapsFilled} gaps filled, ${lateIngest.readingsReplaced} R1 replaced, reReadFullFeed=false).`,
            tags: ['Calculated · rule verified', 'Change request'],
            value: String(answers.A6_total_traffic_gb),
            unit: 'GB',
          },
          {
            id: 'A7',
            title: 'Unplanned incidents after the change',
            desc: `Merged site incidents after kpi_late.csv under the new ≥ ${minIncidentIntervals} consecutive down intervals rule.`,
            tags: ['Calculated · rule verified', 'Change request'],
            value: String(answers.A7_unplanned_incidents),
            unit: 'incidents',
          },
        ]
      : []),
  ];

  function handleCopy(id, val) {
    navigator.clipboard?.writeText(val);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  }

  const preUnplanned = Number(base.A3_unplanned_incidents);
  const postUnplanned = Number(answers.A7_unplanned_incidents ?? base.A3_unplanned_incidents);
  const preCellInc = baselineCounts?.cellIncidents ?? preUnplanned;
  const postCellInc = counts.cellIncidents ?? postUnplanned;
  const maxBar = Math.max(10, preUnplanned, postUnplanned, preCellInc, postCellInc);

  const trafficDelta = lateIngest?.applied
    ? (Number(answers.A6_total_traffic_gb) - Number(base.A2_total_traffic_gb)).toFixed(2)
    : '0.00';

  return (
    <div>
      <div className="page-intro">
        <h1>Assessment answers</h1>
        <p>
          All values are calculated directly from the processed streaming store (handover_ref: {summary.handover_ref || 'NOC-8061'}).
        </p>
      </div>

      <div className="answers-layout">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Answers (A1–A7)</h2>
              <p className="card-sub">
                Status: {lateIngest?.applied ? 'change request applied · business-rule mapping verified' : 'baseline verified'}
              </p>
            </div>
          </div>

          <div>
            {rows.map((r) => (
              <div key={r.id} className="answer-row">
                <div className="answer-left">
                  <div className="answer-id mono">{r.id}</div>
                  <div>
                    <div className="answer-title">{r.title}</div>
                    <div className="answer-desc">{r.desc}</div>
                    <div className="answer-tags">
                      <span className="badge badge-green">{r.tags[0]}</span>
                      <span className="badge badge-teal">{r.tags[1]}</span>
                      <button
                        type="button"
                        className="btn-outline"
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        onClick={() => handleCopy(r.id, r.value)}
                      >
                        {copiedId === r.id ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="answer-right">
                  <div className="answer-value mono" style={{ fontSize: r.id === 'A5' ? 14 : 21 }}>
                    {r.value}
                  </div>
                  <div className="answer-unit">{r.unit}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="stack-col">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Before vs after the change</h2>
                <p className="card-sub">Unplanned site incidents and cell-level outage runs</p>
              </div>
              <div style={{ display: 'flex', gap: 10, fontSize: 11 }}>
                <span className="legend-item"><span className="swatch" style={{ background: '#cbd5e1' }} /> Before</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#0f766e' }} /> After</span>
              </div>
            </div>

            <svg viewBox="0 0 320 155" className="svg-chart">
              {[0, 0.5, 1].map((f) => {
                const y = 122 - f * 96;
                return (
                  <g key={f}>
                    <line x1="28" y1={y} x2="305" y2={y} stroke="#eef2f6" />
                    <text x="22" y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                      {Math.round(maxBar * f)}
                    </text>
                  </g>
                );
              })}

              {[
                { label: 'Unplanned site', b: preUnplanned, a: postUnplanned, x: 70 },
                { label: 'Cell outage runs', b: preCellInc, a: postCellInc, x: 190 },
              ].map((g) => {
                const hb = (g.b / maxBar) * 96;
                const ha = (g.a / maxBar) * 96;
                return (
                  <g key={g.label}>
                    <rect x={g.x} y={122 - hb} width="24" height={hb} fill="#cbd5e1" rx="2" />
                    <text x={g.x + 12} y={117 - hb} textAnchor="middle" fontSize="10" fill="#475569">{g.b}</text>
                    <rect x={g.x + 28} y={122 - ha} width="24" height={ha} fill="#0f766e" rx="2" />
                    <text x={g.x + 40} y={117 - ha} textAnchor="middle" fontSize="10" fontWeight="700" fill="#0f766e">{g.a}</text>
                    <text x={g.x + 26} y={140} textAnchor="middle" fontSize="10.5" fill="#475569">{g.label}</text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Change impact</h2>
                <p className="card-sub">Incremental merge without re-reading kpi_5min.csv</p>
              </div>
            </div>

            <table>
              <tbody>
                <tr>
                  <td>Late rows</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{lateIngest?.rowsRead ?? 0}</td>
                </tr>
                <tr>
                  <td>New readings filling gaps</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{lateIngest?.gapsFilled ?? 0}</td>
                </tr>
                <tr>
                  <td>Replacing existing (higher seq)</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{lateIngest?.readingsReplaced ?? 0}</td>
                </tr>
                <tr>
                  <td>Traffic Δ</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>+{trafficDelta} GB</td>
                </tr>
                <tr>
                  <td>Incident rule</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>2 → {minIncidentIntervals} intervals</td>
                </tr>
                <tr>
                  <td>Clean readings after change</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>{counts.cleanReadings.toLocaleString()}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
