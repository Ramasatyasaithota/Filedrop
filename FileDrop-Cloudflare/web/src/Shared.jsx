import { useEffect, useRef, useState } from 'react';
import { api, cachedGet } from './api';
import { useOnline } from './util';
import FileRow from './FileRow.jsx';
import ShareModal from './ShareModal.jsx';

// "Shared with me": everything other people (or groups I'm in) have sent me.
export default function Shared({ onSeen }) {
  const online = useOnline();
  const [files, setFiles] = useState([]);
  const [stale, setStale] = useState(false);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState(null);
  const [q, setQ] = useState('');
  const newIds = useRef([]);

  const load = async () => {
    try {
      const { data, stale: s } = await cachedGet('/api/files');
      setFiles(data.shared); setStale(s);
      newIds.current = data.shared.filter((f) => f.is_new).map((f) => f.id);
    } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [online]);

  // The "New" badges clear when you leave this tab.
  useEffect(() => () => {
    if (!newIds.current.length || !navigator.onLine) return;
    Promise.all(newIds.current.map((id) => api(`/api/files/${id}/seen`, { method: 'POST' }).catch(() => {}))).then(onSeen);
  }, []);

  const shown = files.filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <div className="toolbar">
        <input className="search" placeholder="Search shared files" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {stale && <div className="banner">Showing saved list. It will refresh when you are back online.</div>}
      {err && <div className="err">{err}</div>}
      {!shown.length && <div className="card muted">Nothing shared with you yet. When someone sends you a file, it appears here with a "New" badge.</div>}
      <div className="files">
        {shown.map((f) => (
          <FileRow key={f.id} f={f} mode="shared" onShare={setModal} onError={setErr} onChanged={() => { load(); }} />
        ))}
      </div>
      {modal && <ShareModal file={modal} onClose={() => setModal(null)} onChanged={load} />}
    </>
  );
}
