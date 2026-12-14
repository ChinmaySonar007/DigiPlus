const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

async function fetchJson(url, options) {
  const res = await fetch(`${API_BASE}${url}`, options);
  const data = await fetchJsonParse(res);
  return data;
}

async function fetchJsonParse(res) {
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export function getHealth() {
  return fetchJson('/api/health');
}

export function getSummary() {
  return fetchJson('/api/summary');
}

export async function uploadCsvFile(filename, file) {
  const res = await fetch(`${API_BASE}/api/upload/${encodeURIComponent(filename)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/csv' },
    body: file,
  });
  return fetchJsonParse(res);
}

export function reloadPipeline() {
  return fetchJson('/api/reload', { method: 'POST' });
}

export function getIncidents(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v) qs.set(k, v);
  });
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return fetchJson(`/api/incidents${suffix}`);
}

export function getHeatmap() {
  return fetchJson('/api/heatmap');
}

export function getSleeping() {
  return fetchJson('/api/sleeping');
}

export function getCellDetail(cellId) {
  return fetchJson(`/api/cell/${encodeURIComponent(cellId)}`);
}

export function runBenchmarkCompare() {
  return fetchJson('/api/benchmark');
}
