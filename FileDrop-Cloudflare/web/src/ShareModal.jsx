import { useEffect, useState } from 'react';
import { api } from './api';
import { copy, expiryText } from './util';

// Share a file with people, groups, or a public link. Re-sharers (people the owner allowed) get a reduced version.
export default function ShareModal({ file, onClose, onChanged }) {
  const [data, setData] = useState({ owner: false, users: [], groups: [], links: [] });
  const [groups, setGroups] = useState([]);
  const [emails, setEmails] = useState('');
  const [note, setNote] = useState('');
  const [allow, setAllow] = useState(false);
  const [groupId, setGroupId] = useState('');
  const [link, setLink] = useState({ password: '', expiresDays: '7', maxDownloads: '' });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    setData(await api(`/api/files/${file.id}/shares`));
    setGroups((await api('/api/groups')).groups);
    onChanged?.();
  };
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);

  const run = async (fn) => {
    setErr(''); setMsg('');
    try { await fn(); await load(); } catch (e) { setErr(e.message); }
  };

  const shareUsers = () => run(async () => {
    const list = emails.split(/[\s,;]+/).filter(Boolean);
    const failed = [];
    for (const email of list) {
      try { await api(`/api/files/${file.id}/share`, { method: 'POST', body: { email, note, allowReshare: allow } }); }
      catch (e) { failed.push(`${email}: ${e.message}`); }
    }
    if (failed.length) throw new Error(failed.join('\n'));
    setEmails(''); setNote(''); setMsg(`Shared with ${list.length} ${list.length > 1 ? 'people' : 'person'}`);
  });

  const shareGroup = () => run(async () => {
    await api(`/api/files/${file.id}/share`, { method: 'POST', body: { groupId, note, allowReshare: allow } });
    setMsg('Shared with the group');
  });

  const makeLink = () => run(async () => {
    const { token } = await api(`/api/files/${file.id}/link`, {
      method: 'POST',
      body: { password: link.password, expiresDays: +link.expiresDays, maxDownloads: +link.maxDownloads || 0 },
    });
    const url = `${location.origin}/s/${token}`;
    await copy(url);
    if (navigator.share) navigator.share({ title: file.name, text: `Download ${file.name}`, url }).catch(() => {});
    setMsg('Link created and copied');
  });

  const del = (path) => run(() => api(path, { method: 'DELETE' }));

  return (
    <div className="modal" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row between"><h2>Share "{file.name}"</h2><button className="ghost small" onClick={onClose}>Done</button></div>

        <h3>Send to people</h3>
        <input placeholder="emails, separated by commas" value={emails} onChange={(e) => setEmails(e.target.value)} />
        <input placeholder="Add a message (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        {data.owner && (
          <label className="check"><input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} /> They can share it with others</label>
        )}
        <button disabled={!emails.trim()} onClick={shareUsers}>Send</button>

        <h3>Send to a group</h3>
        <div className="row">
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">Choose a group</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <button disabled={!groupId} onClick={shareGroup}>Share</button>
        </div>

        {data.owner && (
          <>
            <h3>Public link (no account needed)</h3>
            <div className="grid2">
              <input type="password" placeholder="Password (optional)" value={link.password} onChange={(e) => setLink({ ...link, password: e.target.value })} />
              <select value={link.expiresDays} onChange={(e) => setLink({ ...link, expiresDays: e.target.value })}>
                <option value="1">Expires in 1 day</option><option value="7">Expires in 7 days</option><option value="30">Expires in 30 days</option><option value="0">Never expires</option>
              </select>
              <input type="number" min="1" placeholder="Max downloads (optional)" value={link.maxDownloads} onChange={(e) => setLink({ ...link, maxDownloads: e.target.value })} />
              <button onClick={makeLink}>Create link</button>
            </div>
          </>
        )}

        {msg && <div className="ok">{msg}</div>}
        {err && <div className="err pre">{err}</div>}

        <h3>Who has access</h3>
        {!data.users.length && !data.groups.length && !data.links.length && <div className="muted">Only you so far.</div>}
        {data.users.map((u) => (
          <div className="item" key={u.share_id}>
            <span>{u.name} <span className="muted">{u.email}{u.can_reshare ? ' - can reshare' : ''}</span></span>
            <button className="ghost small" onClick={() => del(`/api/shares/${u.share_id}`)}>Remove</button>
          </div>
        ))}
        {data.groups.map((g) => (
          <div className="item" key={g.share_id}>
            <span>Group: {g.name}</span>
            <button className="ghost small" onClick={() => del(`/api/shares/${g.share_id}`)}>Remove</button>
          </div>
        ))}
        {data.links.map((l) => (
          <div className="item" key={l.token}>
            <span>Link{l.has_password ? ' (password)' : ''} <span className="muted">{l.downloads}{l.max_downloads ? `/${l.max_downloads}` : ''} downloads {expiryText(l.expires_at)}</span></span>
            <span className="acts">
              <button className="ghost small" onClick={async () => setMsg((await copy(`${location.origin}/s/${l.token}`)) ? 'Link copied' : 'Copy failed')}>Copy</button>
              <button className="ghost small" onClick={() => del(`/api/links/${l.token}`)}>Revoke</button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
