async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export function getSummary() {
  return fetchJson('/api/summary');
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
