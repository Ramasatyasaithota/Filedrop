import { useState, useSyncExternalStore } from 'react';
import { subscribe, getItems, retry, cancel } from './uploads';

// Floating upload panel: visible on every tab so uploads keep running while you browse.
export default function UploadTray() {
  const items = useSyncExternalStore(subscribe, getItems);
  const [min, setMin] = useState(false);
  if (!items.length) return null;
  const active = items.filter((i) => i.status !== 'done').length;

  return (
    <div className="tray">
      <div className="tray-head" onClick={() => setMin(!min)}>
        <b>{active ? `Uploading ${active} file${active > 1 ? 's' : ''}` : 'Uploads complete'}</b>
        <span>{min ? '▲' : '▼'}</span>
      </div>
      {!min && items.map((i) => (
        <div className="tray-item" key={i.qid}>
          <div className="row between">
            <span className="name">{i.name}</span>
            <span className="acts">
              {i.status === 'error' && <button className="small" onClick={() => retry(i.qid)}>Retry</button>}
              {i.status !== 'done' && <button className="ghost small" onClick={() => cancel(i.qid)}>✕</button>}
            </span>
          </div>
          <div className="pbar"><div className={i.status === 'error' ? 'bad' : ''} style={{ width: Math.round(i.pct * 100) + '%' }} /></div>
          <div className={'meta' + (i.status === 'error' ? ' errtxt' : '')}>{i.status === 'done' ? '✓ Uploaded' : i.text}</div>
        </div>
      ))}
    </div>
  );
}
