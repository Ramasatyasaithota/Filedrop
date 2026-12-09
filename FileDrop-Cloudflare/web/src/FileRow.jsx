import { useState } from 'react';
import { api, downloadFile, startDownload } from './api';
import { saveOffline, removeSaved, isSaved, offlineUrl } from './offline';
import { fmt, ago, expiryText, fileIcon, useOnline } from './util';

// One file card, used on the Files and Shared tabs.
export default function FileRow({ f, mode, onChanged, onShare, onError }) {
  const online = useOnline();
  const [menu, setMenu] = useState(false);
  const [saving, setSaving] = useState(null); // 0..1 while saving offline
  const [saved, setSaved] = useState(isSaved(f.id));
  const mine = mode === 'mine';

  const download = async () => {
    try {
      if (!online && saved) return startDownload(offlineUrl(f.id, f.name));
      await downloadFile(f.id);
      if (!mine) onChanged?.();
    } catch (e) { onError(e.message); }
  };

  const toggleOffline = async () => {
    setMenu(false);
    try {
      if (saved) { await removeSaved(f.id); setSaved(false); return; }
      setSaving(0);
      await saveOffline(f, setSaving);
      setSaved(true);
    } catch (e) { onError(e.message); }
    setSaving(null);
  };

  const rename = async () => {
    setMenu(false);
    const name = prompt('Rename file', f.name);
    if (!name || name === f.name) return;
    try { await api(`/api/files/${f.id}`, { method: 'PATCH', body: { name } }); onChanged(); } catch (e) { onError(e.message); }
  };

  const remove = async () => {
    setMenu(false);
    if (!confirm(`Delete ${f.name}? It will also disappear for everyone it was shared with.`)) return;
    try { await api(`/api/files/${f.id}`, { method: 'DELETE' }); onChanged(true); } catch (e) { onError(e.message); }
  };

  return (
    <div className="fcard">
      <div className="ficon">{fileIcon(f)}</div>
      <div className="fbody">
        <div className="name">{f.name} {f.is_new ? <span className="tag new">New</span> : null}{saved ? <span className="tag">Offline</span> : null}</div>
        <div className="meta">
          {fmt(f.size)} - {ago(mine ? f.created_at : f.shared_at || f.created_at)}
          {!mine && ` - from ${f.shared_by_name || f.owner_name}`}
          {mine && f.share_count ? ` - shared with ${f.share_count}` : ''}
          {f.expires_at ? ` - ${expiryText(f.expires_at)}` : ''}
        </div>
        {f.note && <div className="note">"{f.note}"</div>}
        {saving !== null && <div className="pbar"><div style={{ width: Math.round(saving * 100) + '%' }} /></div>}
        <div className="facts">
          <button className="small" disabled={!online && !saved} onClick={download}>⬇ Download</button>
          {(mine || f.can_reshare) && <button className="ghost small" disabled={!online} onClick={() => onShare(f)}>Share</button>}
          <div className="menuwrap">
            <button className="ghost small" onClick={() => setMenu(!menu)}>⋯</button>
            {menu && (
              <div className="menu" onMouseLeave={() => setMenu(false)}>
                <button onClick={toggleOffline} disabled={!online && !saved}>{saved ? 'Remove offline copy' : 'Save for offline'}</button>
                {mine && <button onClick={rename} disabled={!online}>Rename</button>}
                {mine && <button className="danger" onClick={remove} disabled={!online}>Delete</button>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
