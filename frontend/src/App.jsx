import React, { useEffect, useState } from 'react';
import {
  getHeatmap,
  getIncidents,
  getSleeping,
  getSummary,
  runBenchmarkCompare,
} from './api.js';
import CellDetailModal from './components/CellDetailModal.jsx';
import HeatmapView from './components/HeatmapView.jsx';
import HudSidebar from './components/HudSidebar.jsx';
import IncidentsView from './components/IncidentsView.jsx';
import SleepingView from './components/SleepingView.jsx';
import SummaryCards from './components/SummaryCards.jsx';

export default function App() {
  const [activeTab, setActiveTab] = useState('heatmap');
  const [summary, setSummary] = useState(null);
  const [incidentsData, setIncidentsData] = useState(null);
  const [heatmap, setHeatmap] = useState(null);
  const [sleepingData, setSleepingData] = useState(null);
  const [benchmark, setBenchmark] = useState(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState(false);
  const [selectedCellId, setSelectedCellId] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([getSummary(), getIncidents(), getHeatmap(), getSleeping()])
      .then(([sumRes, incRes, hmRes, slpRes]) => {
        setSummary(sumRes);
        setIncidentsData(incRes);
        setHeatmap(hmRes);
        setSleepingData(slpRes);
        if (sumRes.benchmark) setBenchmark(sumRes.benchmark);
      })
      .catch((err) => setError(err.message));
  }, []);

  async function handleRunBenchmark() {
    setBenchmarkLoading(true);
    try {
      const res = await runBenchmarkCompare();
      setBenchmark(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBenchmarkLoading(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <div className="title-row">
            <h1>TowerWatch · Mobile Network Shift Console</h1>
            <span className="ref-pill mono">
              handover_ref: {summary?.handover_ref || 'NOC-8061'}
            </span>
          </div>
          <p className="muted">
            480 cells · 48h feed (2026-12-07 00:00 UTC → 2026-12-09 00:00 UTC) · Streaming multi-worker pipeline
          </p>
        </div>

        <nav className="main-tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'heatmap' ? 'active' : ''}`}
            onClick={() => setActiveTab('heatmap')}
          >
            Cell-Time Map (480×576)
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'incidents' ? 'active' : ''}`}
            onClick={() => setActiveTab('incidents')}
          >
            Incidents ({incidentsData?.incidents?.length ?? '…'})
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'sleeping' ? 'active' : ''}`}
            onClick={() => setActiveTab('sleeping')}
          >
            Sleeping Cells ({sleepingData?.suspectCount ?? '…'})
          </button>
        </nav>
      </header>

      {error && <div className="error-banner">API Error: {error}</div>}

      <SummaryCards summary={summary} onSelectCell={setSelectedCellId} />

      <main className="main-content">
        {activeTab === 'heatmap' && (
          <div className="hud-workspace">
            <HeatmapView heatmap={heatmap} onSelectCell={setSelectedCellId} />
            <HudSidebar
              summary={summary}
              incidentsData={incidentsData}
              sleepingData={sleepingData}
              benchmark={benchmark}
              benchmarkLoading={benchmarkLoading}
              onRunBenchmark={handleRunBenchmark}
              onSelectCell={setSelectedCellId}
              onOpenTab={setActiveTab}
            />
          </div>
        )}
        {activeTab === 'incidents' && (
          <IncidentsView
            incidentsData={incidentsData}
            maintenanceWindows={summary?.maintenanceWindows}
            onSelectCell={setSelectedCellId}
          />
        )}
        {activeTab === 'sleeping' && (
          <SleepingView sleepingData={sleepingData} onSelectCell={setSelectedCellId} />
        )}
      </main>

      <CellDetailModal cellId={selectedCellId} onClose={() => setSelectedCellId(null)} />
    </div>
  );
}
