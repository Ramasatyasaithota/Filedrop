import { useEffect, useState } from 'react';
import { api, downloadFile } from './api';
import { fmt, ago } from './util';

function GroupView({ id, me, onBack }) {
  const [d, setD] = useState(null);
  const [email, setEmail] = useState('');
  const [err, setErr] = useState('');

  const load = () => api(`/api/groups/${id}`).then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);

  const run = async (fn) => { setErr(''); try { await fn(); await load(); } catch (e) { setErr(e.message); } };

  if (!d) return <div className="card muted">{err || 'Loading...'}</div>;
  const admin = d.role === 'admin';
  const owner = d.group.owner_id === me;

  return (
    <>
      <div className="row between">
        <button className="ghost small" onClick={onBack}>Back</button>
        {owner
          ? <button className="ghost small" onClick={async () => { if (confirm('Delete this group?')) { await api(`/api/groups/${id}`, { method: 'DELETE' }); onBack(); } }}>Delete group</button>
          : <button className="ghost small" onClick={async () => { if (confirm('Leave this group?')) { await api(`/api/groups/${id}/members/${me}`, { method: 'DELETE' }); onBack(); } }}>Leave group</button>}
      </div>
      <h2 className="gh">{d.group.name}</h2>

      <section className="card">
        <h3>Members ({d.members.length})</h3>
        {d.members.map((m) => (
          <div className="item" key={m.id}>
            <span>{m.name} <span className="muted">{m.email} {m.role === 'admin' ? '- admin' : ''}</span></span>
            {admin && m.id !== d.group.owner_id && <button className="ghost small" onClick={() => run(() => api(`/api/groups/${id}/members/${m.id}`, { method: 'DELETE' }))}>Remove</button>}
          </div>
        ))}
        {admin && (
          <div className="row">
            <input placeholder="Add member by email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button disabled={!email} onClick={() => run(async () => { await api(`/api/groups/${id}/members`, { method: 'POST', body: { email } }); setEmail(''); })}>Add</button>
          </div>
        )}
        {err && <div className="err">{err}</div>}
      </section>

      <section className="card">
        <h3>Files shared with this group</h3>
        {!d.files.length && <div className="muted">Nothing yet. Open one of your files and choose Share, then pick this group.</div>}
        {d.files.map((f) => (
          <div className="item" key={f.id}>
            <div><div className="name">{f.name}</div><div className="meta">{fmt(f.size)} - {ago(f.created_at)} - from {f.owner_name}</div></div>
            <button className="small" onClick={() => downloadFile(f.id).catch((e) => setErr(e.message))}>Download</button>
          </div>
        ))}
      </section>
    </>
  );
}

export default function Groups() {
  const [groups, setGroups] = useState([]);
  const [name, setName] = useState('');
  const [open, setOpen] = useState(null);
  const [err, setErr] = useState('');
  const [me, setMe] = useState('');

  const load = () => api('/api/groups').then((d) => setGroups(d.groups)).catch((e) => setErr(e.message));
  useEffect(() => { load(); api('/api/me').then((d) => setMe(d.user.id)); }, []);

  const create = async () => {
    setErr('');
    try { await api('/api/groups', { method: 'POST', body: { name } }); setName(''); load(); } catch (e) { setErr(e.message); }
  };

  if (open) return <GroupView id={open} me={me} onBack={() => { setOpen(null); load(); }} />;

  return (
    <>
      <section className="card">
        <h3>Create a group</h3>
        <div className="row">
          <input placeholder="e.g. Family, Wedding clients, Team" value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={!name.trim()} onClick={create}>Create</button>
        </div>
        {err && <div className="err">{err}</div>}
      </section>
      <section className="card">
        <h3>Your groups</h3>
        {!groups.length && <div className="muted">No groups yet.</div>}
        {groups.map((g) => (
          <div className="item clickable" key={g.id} onClick={() => setOpen(g.id)}>
            <span className="name">{g.name}</span>
            <span className="meta">{g.members} members {g.role === 'admin' ? '- admin' : ''}</span>
          </div>
        ))}
      </section>
    </>
  );
}
