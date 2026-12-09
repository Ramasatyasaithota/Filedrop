import { useEffect, useState } from 'react';

export const fmt = (b) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < 4) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
};

export const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

export const expiryText = (t) => (t ? `expires ${new Date(t).toLocaleDateString()}` : '');

export const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};

export const fileIcon = (f) => {
  const t = f.type || '';
  const n = (f.name || '').toLowerCase();
  if (t.startsWith('image/')) return '🖼️';
  if (t.startsWith('video/')) return '🎬';
  if (t.startsWith('audio/')) return '🎵';
  if (t === 'application/pdf' || n.endsWith('.pdf')) return '📄';
  if (/\.(zip|rar|7z|tar|gz)$/.test(n)) return '🗜️';
  if (/\.(raw|cr2|cr3|nef|arw|dng)$/.test(n)) return '📷';
  if (/\.(psd|ai|fig|xd)$/.test(n)) return '🎨';
  return '📦';
};

export const useOnline = () => {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const a = () => setOn(true), b = () => setOn(false);
    window.addEventListener('online', a);
    window.addEventListener('offline', b);
    return () => { window.removeEventListener('online', a); window.removeEventListener('offline', b); };
  }, []);
  return on;
};
