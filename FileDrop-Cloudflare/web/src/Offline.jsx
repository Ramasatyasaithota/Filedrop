import { useEffect, useState } from 'react';
import { savedMap, removeSaved, offlineUrl } from './offline';
import { startDownload } from './api';
import { fmt, ago, fileIcon, useOnline } from './util';

// Files saved on this device. They open and download with no internet.
export default function Offline() {
  const online = useOnline();
  const [saved, setSaved] = useState(Object.values(savedMap()));
  const [quota, setQuota] = useState(null);

  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setQuota(e)).catch(() => {});
  }, [saved.length]);

  const remove = async (id) => { await removeSaved(id); setSaved(Object.values(savedMap())); };

  return (
    <>
      <div className="card">
        <h3>How offline works</h3>
        <p className="muted small-p">
          Uploads you start without internet are queued on this device and sent automatically when you reconnect.
          Files you "Save for offline" stay on this device and can be downloaded or opened with no connection.
          Sending to other people always needs internet.
        </p>
        <div className="meta">
          {online ? 'You are online.' : 'You are offline.'}
          {quota ? ` Device storage used by FileDrop: ${fmt(quota.usage || 0)} of about ${fmt(quota.quota || 0)} available.` : ''}
        </div>
      </div>

      {!saved.length && <div className="card muted">No offline files yet. Open a file's ⋯ menu and choose "Save for offline".</div>}
      <div className="files">
        {saved.sort((a, b) => b.at - a.at).map((f) => (
          <div className="fcard" key={f.id}>
            <div className="ficon">{fileIcon(f)}</div>
            <div className="fbody">
              <div className="name">{f.name}</div>
              <div className="meta">{fmt(f.size)} - saved {ago(f.at)}</div>
              <div className="facts">
                <button className="small" onClick={() => startDownload(offlineUrl(f.id, f.name))}>⬇ Download</button>
                <button className="ghost small" onClick={() => remove(f.id)}>Remove from device</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
