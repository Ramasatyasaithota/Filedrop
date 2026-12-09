// Offline support: (1) an upload queue stored in IndexedDB, (2) files saved on the device via Cache Storage.
import { api } from './api';

// ---- upload queue (survives closing the app; files are kept as Blobs) ----
function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('fd_offline', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('queue', { keyPath: 'qid' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function tx(mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction('queue', mode);
        const req = fn(t.objectStore('queue'));
        t.oncomplete = () => resolve(req?.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}
export const queueAdd = (rec) => tx('readwrite', (s) => s.put(rec));
export const queueAll = () => tx('readonly', (s) => s.getAll());
export const queueDel = (qid) => tx('readwrite', (s) => s.delete(qid));

// ---- files saved for offline use ----
const META = 'fd_saved';
export const savedMap = () => {
  try { return JSON.parse(localStorage.getItem(META) || '{}'); } catch { return {}; }
};
const writeSaved = (m) => localStorage.setItem(META, JSON.stringify(m));
export const isSaved = (id) => !!savedMap()[id];
export const offlineUrl = (id, name) => `/offline/${id}?n=${encodeURIComponent(name)}`;

export async function saveOffline(file, onProgress) {
  if (!('caches' in self)) throw new Error('This browser cannot save files offline');
  const { url } = await api(`/api/files/${file.id}/ticket`, { method: 'POST' });
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error('Download failed');
  const total = Number(res.headers.get('content-length')) || file.size;
  const reader = res.body.getReader();
  let got = 0;
  const stream = new ReadableStream({
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) return c.close();
      got += value.length;
      onProgress?.(got / total);
      c.enqueue(value);
    },
    cancel() { reader.cancel(); },
  });
  const cache = await caches.open('fd-files');
  await cache.put(
    `/offline/${file.id}`,
    new Response(stream, { headers: { 'content-type': file.type || 'application/octet-stream', 'content-length': String(total) } })
  );
  const m = savedMap();
  m[file.id] = { id: file.id, name: file.name, size: file.size, type: file.type, at: Date.now() };
  writeSaved(m);
}

export async function removeSaved(id) {
  try { await (await caches.open('fd-files')).delete(`/offline/${id}`); } catch { /* ignore */ }
  const m = savedMap();
  delete m[id];
  writeSaved(m);
}
