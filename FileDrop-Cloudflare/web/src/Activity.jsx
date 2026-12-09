import { useEffect, useState } from 'react';
import { cachedGet } from './api';
import { ago } from './util';

const label = {
  upload: 'uploaded',
  download: 'downloaded',
  share: 'shared',
  'public-download': 'downloaded via public link',
};

export default function Activity() {
  const [events, setEvents] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { cachedGet('/api/activity').then((r) => setEvents(r.data.events)).catch((e) => setErr(e.message)); }, []);

  return (
    <section className="card">
      <h3>Recent activity on your files</h3>
      {err && <div className="err">{err}</div>}
      {events && !events.length && <div className="muted">No activity yet.</div>}
      {events?.map((e) => (
        <div className="item" key={e.id}>
          <span><b>{e.actor || 'Someone'}</b> {label[e.action] || e.action} <span className="name">{e.file_name}</span></span>
          <span className="meta">{ago(e.created_at)}</span>
        </div>
      ))}
    </section>
  );
}
