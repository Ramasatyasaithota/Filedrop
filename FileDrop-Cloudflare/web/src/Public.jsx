import { useEffect, useState } from 'react';
import { api, startDownload } from './api';
import { fmt } from './util';

// Page opened by someone who received a public link. No account needed.
export default function Public({ token }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api(`/api/s/${token}`).then(setInfo).catch((e) => setErr(e.message)); }, [token]);

  const go = async () => {
    setBusy(true); setErr('');
    try {
      const { url } = await api(`/api/s/${token}/ticket`, { method: 'POST', body: { password: pw } });
      startDownload(url);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <main className="wrap narrow">
      <h1 className="logo big">FileDrop</h1>
      <div className="card center">
        {!info && !err && <div className="muted">Loading...</div>}
        {info && (
          <>
            <div className="ic big">📦</div>
            <div className="name">{info.name}</div>
            <div className="meta">{fmt(info.size)} - shared by {info.owner}</div>
            {info.needsPassword && <input type="password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />}
            <button onClick={go} disabled={busy || (info.needsPassword && !pw)}>{busy ? 'Preparing...' : 'Download'}</button>
          </>
        )}
        {err && <div className="err">{err}</div>}
      </div>
    </main>
  );
}
