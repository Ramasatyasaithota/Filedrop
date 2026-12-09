import { useEffect, useMemo, useRef, useState } from 'react';
import { cachedGet } from './api';
import { enqueue, onUploadDone } from './uploads';
import { useOnline } from './util';
import FileRow from './FileRow.jsx';
import ShareModal from './ShareModal.jsx';

const SORTS = {
  new: (a, b) => b.created_at - a.created_at,
  old: (a, b) => a.created_at - b.created_at,
  name: (a, b) => a.name.localeCompare(b.name),
  size: (a, b) => b.size - a.size,
};

export default function Files({ refreshUser }) {
  const online = useOnline();
  const [files, setFiles] = useState([]);
  const [stale, setStale] = useState(false);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('new');
  const [days, setDays] = useState('0');
  const [err, setErr] = useState('');
  const [modal, setModal] = useState(null);
  const [over, setOver] = useState(false);
  const input = useRef();

  const load = async () => {
    try {
      const { data, stale: s } = await cachedGet('/api/files');
      setFiles(data.mine); setStale(s);
    } catch (e) { setErr(e.message); }
  };
  useEffect(() => { load(); }, [online]);
  useEffect(() => onUploadDone(() => { load(); refreshUser(); }), []);

  const shown = useMemo(
    () => files.filter((f) => f.name.toLowerCase().includes(q.toLowerCase())).sort(SORTS[sort]),
    [files, q, sort]
  );

  const pick = (list) => { if (list.length) enqueue(list, parseInt(days, 10)); };

  return (
    <>
      <section
        className={'drop' + (over ? ' over' : '')}
        onClick={() => input.current.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); pick([...e.dataTransfer.files]); }}
      >
        <span className="ic">☁️</span>
        <b>Tap to upload, or drop files here</b>
        <small className="muted">{online ? 'Fast parallel upload. Resumes if your connection drops.' : 'You are offline: files will be queued and sent automatically when you reconnect.'}</small>
        <input ref={input} type="file" multiple hidden onChange={(e) => { pick([...e.target.files]); e.target.value = ''; }} />
      </section>

      <div className="toolbar">
        <input className="search" placeholder="Search files" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="new">Newest</option><option value="old">Oldest</option><option value="name">Name</option><option value="size">Largest</option>
        </select>
        <select value={days} onChange={(e) => setDays(e.target.value)} title="Auto-delete uploads after">
          <option value="0">Keep forever</option><option value="1">Delete after 1 day</option><option value="7">Delete after 7 days</option><option value="30">Delete after 30 days</option>
        </select>
      </div>

      {stale && <div className="banner">Showing saved list. It will refresh when you are back online.</div>}
      {err && <div className="err">{err}</div>}
      {!shown.length && <div className="card muted">{files.length ? 'No files match your search.' : 'No files yet. Upload your first one above.'}</div>}

      <div className="files">
        {shown.map((f) => (
          <FileRow key={f.id} f={f} mode="mine" onShare={setModal} onError={setErr}
            onChanged={(gone) => { load(); if (gone) refreshUser(); }} />
        ))}
      </div>

      {modal && <ShareModal file={modal} onClose={() => setModal(null)} onChanged={load} />}
    </>
  );
}
