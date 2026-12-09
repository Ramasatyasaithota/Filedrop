const KEY = 'fd_token';
export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256hex = async (blob) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function api(path, { method = 'GET', body } = {}) {
  const token = getToken();
  const res = await fetch(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// GET with an offline fallback: shows the last known list when there is no internet.
export async function cachedGet(path) {
  const key = 'fd_c:' + path;
  try {
    const data = await api(path);
    try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* storage full */ }
    return { data, stale: false };
  } catch (e) {
    const raw = localStorage.getItem(key);
    if (raw && (e instanceof TypeError || !navigator.onLine)) return { data: JSON.parse(raw), stale: true };
    throw e;
  }
}

export const clearCache = () =>
  Object.keys(localStorage).filter((k) => k.startsWith('fd_c:') || k === 'fd_saved').forEach((k) => localStorage.removeItem(k));

// Browser-native download: no memory limits, shows the browser's own progress, supports resume.
export function startDownload(url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function downloadFile(id) {
  const { url } = await api(`/api/files/${id}/ticket`, { method: 'POST' });
  startDownload(url);
}

function putPart(fileId, n, blob, onBytes, sha) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', `/api/files/${fileId}/part/${n}`);
    x.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    if (sha) x.setRequestHeader('x-part-sha256', sha);
    x.upload.onprogress = (e) => onBytes(e.loaded);
    x.onload = () => {
      if (x.status === 200) resolve(JSON.parse(x.responseText));
      else {
        let msg = `Upload error ${x.status}`;
        try { msg = JSON.parse(x.responseText).error || msg; } catch { /* keep default */ }
        reject(new Error(msg));
      }
    };
    x.onerror = () => reject(new Error('Network error'));
    x.send(blob);
  });
}

/**
 * Fast + resumable upload. Parts go up in parallel (4 at a time), each retried on failure.
 * `rec` is persisted after every part, so an interrupted upload (offline, closed tab) continues where it stopped.
 */
export async function uploadRecord(rec, persist, onProgress) {
  const { file } = rec;
  if (!rec.fileId) {
    const init = await api('/api/files/init', {
      method: 'POST',
      body: { name: file.name, size: file.size, type: file.type, expiresDays: rec.expiresDays },
    });
    rec.fileId = init.fileId;
    rec.partSize = init.partSize;
    rec.hashParts = !!init.hashParts;
    rec.parts = [];
    await persist(rec);
  }
  const total = Math.ceil(file.size / rec.partSize);
  const done = new Set(rec.parts.map((p) => p.partNumber));
  const todo = [];
  for (let n = 1; n <= total; n++) if (!done.has(n)) todo.push(n);

  const inflight = {};
  let completed = rec.parts.reduce((sum, p) => sum + (p.size || 0), 0);
  const startBytes = completed;
  const t0 = Date.now();
  const report = () => {
    const loaded = Math.min(file.size, completed + Object.values(inflight).reduce((a, b) => a + b, 0));
    onProgress({ loaded, total: file.size, speed: Math.max(0, loaded - startBytes) / Math.max(0.5, (Date.now() - t0) / 1000) });
  };
  report();

  let failure = null;
  const worker = async () => {
    while (todo.length && !failure && !rec.cancelled) {
      const n = todo.shift();
      const blob = file.slice((n - 1) * rec.partSize, Math.min(file.size, n * rec.partSize));
      // Some storage backends need a checksum per part; computing it here keeps the server fast.
      const sha = rec.hashParts ? await sha256hex(blob) : null;
      for (let tries = 0; ; tries++) {
        try {
          const part = await putPart(rec.fileId, n, blob, (l) => { inflight[n] = l; report(); }, sha);
          delete inflight[n];
          completed += blob.size;
          rec.parts.push({ partNumber: part.partNumber, etag: part.etag, size: blob.size });
          await persist(rec);
          report();
          break;
        } catch (e) {
          delete inflight[n];
          if (!navigator.onLine || tries >= 3 || /not found/i.test(e.message)) { failure = e; return; }
          await sleep(1200 * (tries + 1));
        }
      }
    }
  };
  const conc = navigator.connection?.saveData ? 2 : 4;
  await Promise.all(Array.from({ length: Math.min(conc, todo.length) }, worker));
  if (rec.cancelled) throw new Error('Cancelled');
  if (failure) throw failure;

  const parts = [...rec.parts].sort((a, b) => a.partNumber - b.partNumber).map(({ partNumber, etag }) => ({ partNumber, etag }));
  return api(`/api/files/${rec.fileId}/complete`, { method: 'POST', body: { parts } });
}
