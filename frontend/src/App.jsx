import React, { useEffect, useMemo, useState } from 'react';
import {
  getHealth,
  getHeatmap,
  getIncidents,
  getSleeping,
  getSummary,
  reloadPipeline,
  runBenchmarkCompare,
  uploadCsvFile,
} from './api.js';
import CellDetailModal from './components/CellDetailModal.jsx';
import HeatmapView from './components/HeatmapView.jsx';
import IncidentsView from './components/IncidentsView.jsx';
import OverviewView from './components/OverviewView.jsx';
import PipelineView from './components/PipelineView.jsx';
import SleepingView from './components/SleepingView.jsx';
import { formatUtcOrIst } from './utils/time.js';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview' },
  { id: 'heatmap', label: 'Network Heatmap' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'sleeping', label: 'Sleeping Cells' },
  { id: 'pipeline', label: 'Pipeline & Performance' },
];

function NavIcon({ id }) {
  const props = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' };
  if (id === 'overview') {
    return (
      <svg {...props}>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    );
  }
  if (id === 'heatmap') {
    return (
      <svg {...props}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <line x1="9" y1="4" x2="9" y2="20" />
        <line x1="15" y1="4" x2="15" y2="20" />
      </svg>
    );
  }
  if (id === 'incidents') {
    return (
      <svg {...props}>
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    );
  }
  if (id === 'sleeping') {
    return (
      <svg {...props}>
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  if (id === 'pipeline') {
    return (
      <svg {...props}>
        <line x1="18" y1="20" x2="18" y2="10" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="6" y1="20" x2="6" y2="14" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="9" y1="13" x2="15" y2="13" />
      <line x1="9" y1="17" x2="15" y2="17" />
    </svg>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [railExpanded, setRailExpanded] = useState(false);
  const [summary, setSummary] = useState(null);
  const [incidentsData, setIncidentsData] = useState(null);
  const [heatmap, setHeatmap] = useState(null);
  const [sleepingData, setSleepingData] = useState(null);
  const [benchmark, setBenchmark] = useState(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState(false);
  const [selectedCellId, setSelectedCellId] = useState(null);
  const [error, setError] = useState(null);
  const [healthInfo, setHealthInfo] = useState(null);
  const [uploading, setUploading] = useState(false);

  // Global header filters & timezone
  const [searchQuery, setSearchQuery] = useState('');
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [clusterFilter, setClusterFilter] = useState('ALL');
  const [tz, setTz] = useState('UTC');

  async function loadAllData() {
    setError(null);
    const health = await getHealth();
    setHealthInfo(health);
    if (!health.ready) return;
    const [sumRes, incRes, hmRes, slpRes] = await Promise.all([
      getSummary(),
      getIncidents(),
      getHeatmap(),
      getSleeping(),
    ]);
    setSummary(sumRes);
    setIncidentsData(incRes);
    setHeatmap(hmRes);
    setSleepingData(slpRes);
    if (sumRes.benchmark) setBenchmark(sumRes.benchmark);
  }

  useEffect(() => {
    loadAllData().catch((err) => setError(err.message));
  }, []);

  async function handleCsvUpload(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const filesToSend = ['kpi_5min.csv', 'cells.csv', 'maintenance.csv', 'kpi_late.csv']
      .map((name) => ({ name, file: form.elements[name]?.files?.[0] }))
      .filter((item) => Boolean(item.file));

    if (filesToSend.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const item of filesToSend) {
        await uploadCsvFile(item.name, item.file);
      }
      await reloadPipeline();
      await loadAllData();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  const sites = useMemo(() => {
    if (!heatmap) return [];
    return Array.from(new Set(heatmap.cells.map((c) => c.site_id))).sort();
  }, [heatmap]);

  const clusters = useMemo(() => {
    if (!heatmap) return [];
    return Array.from(new Set(heatmap.cells.map((c) => c.cluster))).sort();
  }, [heatmap]);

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

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab);
  const filters = {
    search: searchQuery,
    site: siteFilter,
    vendor: vendorFilter,
    cluster: clusterFilter,
  };

  return (
    <div className="shell-layout">
      <aside className={`left-rail ${railExpanded ? 'expanded' : ''}`}>
        <div className="rail-brand" title="TowerWatch NOC-8061">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
          </svg>
          {railExpanded && <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>TOWERWATCH</span>}
        </div>

        <nav className="rail-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rail-btn ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => setActiveTab(item.id)}
              title={item.label}
            >
              <NavIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <button
          type="button"
          className="rail-collapse-btn"
          onClick={() => setRailExpanded((e) => !e)}
          title={railExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
      </aside>

      <div className="workspace-area">
        <header className="top-header">
          <div className="header-left">
            <span className="brand-wordmark">TOWERWATCH</span>
            <div className="header-page-meta">
              <div className="header-page-title">
                <span>{activeNav?.label}</span>
                <span className="ref-badge mono">handover_ref: {summary?.handover_ref || 'NOC-8061'}</span>
              </div>
              <div className="header-sub mono">
                Historical replay · {formatUtcOrIst('2026-12-07T00:00:00Z', tz)} → {formatUtcOrIst('2026-12-09T00:00:00Z', tz)}
              </div>
            </div>
          </div>

          <div className="header-controls">
            <div className="search-box">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                placeholder="Search cell (e.g. MH1416)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select className="filter-select" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
              <option value="ALL">Site: All sites</option>
              {sites.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>

            <select className="filter-select" value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)}>
              <option value="ALL">Vendor: All</option>
              <option value="ALPHA">ALPHA</option>
              <option value="BRAVO">BRAVO</option>
              <option value="CHARLIE">CHARLIE</option>
            </select>

            <select className="filter-select" value={clusterFilter} onChange={(e) => setClusterFilter(e.target.value)}>
              <option value="ALL">Cluster: All</option>
              {clusters.map((cl) => (
                <option key={cl} value={cl}>{cl}</option>
              ))}
            </select>

            <div className="tz-pill">
              <button
                type="button"
                className={`tz-btn ${tz === 'UTC' ? 'active' : ''}`}
                onClick={() => setTz('UTC')}
              >
                UTC
              </button>
              <button
                type="button"
                className={`tz-btn ${tz === 'IST' ? 'active' : ''}`}
                onClick={() => setTz('IST')}
              >
                IST
              </button>
            </div>
          </div>
        </header>

        <main className="page-container">
          {error && <div className="error-banner">API Error: {error}</div>}

          {healthInfo && !healthInfo.ready ? (
            <div className="card" style={{ maxWidth: 680 }}>
              <div className="card-header">
                <div>
                  <h2 className="card-title">Cloud Dataset Initialization</h2>
                  <p className="card-sub">
                    Server is live, waiting for gitignored CSV files in <code className="mono">{healthInfo.dataDir}</code> (missing: <strong className="mono">{healthInfo.missingFiles?.join(', ')}</strong>).
                  </p>
                </div>
              </div>
              <form onSubmit={handleCsvUpload} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
                <label style={{ fontSize: 12.5 }}>
                  <strong>kpi_5min.csv</strong> (required): <input type="file" name="kpi_5min.csv" accept=".csv" />
                </label>
                <label style={{ fontSize: 12.5 }}>
                  <strong>cells.csv</strong> (required): <input type="file" name="cells.csv" accept=".csv" />
                </label>
                <label style={{ fontSize: 12.5 }}>
                  <strong>maintenance.csv</strong> (required): <input type="file" name="maintenance.csv" accept=".csv" />
                </label>
                <label style={{ fontSize: 12.5 }}>
                  <strong>kpi_late.csv</strong> (optional change request): <input type="file" name="kpi_late.csv" accept=".csv" />
                </label>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button type="submit" className="btn-outline" disabled={uploading}>
                    {uploading ? 'Streaming CSVs & Running Pipeline...' : 'Upload CSVs & Start Pipeline'}
                  </button>
                  <button type="button" className="btn-outline" onClick={() => reloadPipeline().then(loadAllData).catch((err) => setError(err.message))}>
                    Reload from Disk
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
            <OverviewView
              summary={summary}
              heatmap={heatmap}
              incidentsData={incidentsData}
              sleepingData={sleepingData}
              filters={filters}
              tz={tz}
              onOpenHeatmap={() => setActiveTab('heatmap')}
              onSelectCell={setSelectedCellId}
            />
          )}

          {activeTab === 'heatmap' && (
            <HeatmapView
              heatmap={heatmap}
              incidentsData={incidentsData}
              maintenanceWindows={summary?.maintenanceWindows}
              filters={filters}
              tz={tz}
              onSelectCell={setSelectedCellId}
            />
          )}

          {activeTab === 'incidents' && (
            <IncidentsView
              incidentsData={incidentsData}
              maintenanceWindows={summary?.maintenanceWindows}
              filters={filters}
              tz={tz}
              onFilterSite={setSiteFilter}
              onSelectCell={setSelectedCellId}
            />
          )}

          {activeTab === 'sleeping' && (
            <SleepingView
              sleepingData={sleepingData}
              filters={filters}
              tz={tz}
              onSelectCell={setSelectedCellId}
            />
          )}

          {activeTab === 'pipeline' && (
            <PipelineView
              summary={summary}
              benchmark={benchmark}
              benchmarkLoading={benchmarkLoading}
              onRunBenchmark={handleRunBenchmark}
              tz={tz}
              onSelectCell={setSelectedCellId}
            />
          )}
            </>
          )}
        </main>
      </div>

      <CellDetailModal cellId={selectedCellId} tz={tz} onClose={() => setSelectedCellId(null)} />
    </div>
  );
}
