// Global upload manager: a queue that keeps working while you browse other tabs,
// waits for internet when offline, and resumes automatically when it returns.
import { uploadRecord } from './api';
import { queueAdd, queueAll, queueDel } from './offline';
import { fmt } from './util';

let items = [];
const mem = new Map(); // qid -> record (holds the File)
const subs = new Set();
const doneHooks = new Set();
const emit = () => subs.forEach((f) => f());
const upd = (qid, patch) => { items = items.map((i) => (i.qid === qid ? { ...i, ...patch } : i)); emit(); };

export const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export const getItems = () => items;
export const onUploadDone = (f) => { doneHooks.add(f); return () => doneHooks.delete(f); };

export async function enqueue(files, expiresDays = 0) {
  for (const file of files) {
    const rec = { qid: crypto.randomUUID(), file, expiresDays, fileId: null, parts: [], partSize: 0, createdAt: Date.now() };
    mem.set(rec.qid, rec);
    try { await queueAdd(rec); } catch { /* storage full: still uploads while the app stays open */ }
    items = [...items, { qid: rec.qid, name: file.name, size: file.size, pct: 0, status: 'queued', text: navigator.onLine ? 'Waiting...' : 'Waiting for internet' }];
  }
  emit();
  pump();
}

async function run(qid) {
  const rec = mem.get(qid);
  const persist = (r) => queueAdd(r).catch(() => {});
  upd(qid, { status: 'uploading', text: 'Starting...' });
  const progress = (p) => upd(qid, { pct: p.loaded / p.total, text: `${fmt(p.loaded)} of ${fmt(p.total)} - ${fmt(p.speed)}/s` });
  try {
    try {
      await uploadRecord(rec, persist, progress);
    } catch (e) {
      // The server dropped an old half-finished upload: start it again from scratch.
      if (/not found/i.test(e.message) && rec.fileId) {
        rec.fileId = null; rec.parts = [];
        await uploadRecord(rec, persist, progress);
      } else throw e;
    }
    mem.delete(qid);
    await queueDel(qid).catch(() => {});
    upd(qid, { status: 'done', pct: 1, text: 'Uploaded' });
    doneHooks.forEach((f) => f());
    setTimeout(() => { items = items.filter((i) => i.qid !== qid); emit(); }, 4000);
  } catch (e) {
    if (e.message === 'Cancelled') return;
    if (!navigator.onLine) upd(qid, { status: 'queued', text: 'Waiting for internet' });
    else upd(qid, { status: 'error', text: e.message });
  }
}

let running = false;
export async function pump() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      if (!navigator.onLine) break;
      const next = items.find((i) => i.status === 'queued');
      if (!next) break;
      await run(next.qid);
    }
  } finally { running = false; }
}

export const retry = (qid) => { upd(qid, { status: 'queued', text: 'Waiting...' }); pump(); };

export async function cancel(qid) {
  const rec = mem.get(qid);
  if (rec) rec.cancelled = true;
  mem.delete(qid);
  await queueDel(qid).catch(() => {});
  items = items.filter((i) => i.qid !== qid);
  emit();
}

let started = false;
export async function initUploads() {
  if (started) return;
  started = true;
  window.addEventListener('online', pump);
  try {
    for (const rec of await queueAll()) {
      if (mem.has(rec.qid)) continue;
      mem.set(rec.qid, rec);
      items = [...items, { qid: rec.qid, name: rec.file.name, size: rec.file.size, pct: 0, status: 'queued', text: 'Resuming...' }];
    }
    emit();
  } catch { /* IndexedDB unavailable */ }
  pump();
}
