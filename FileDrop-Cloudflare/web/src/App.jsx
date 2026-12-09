import { useCallback, useEffect, useState } from 'react';
import { api, cachedGet, clearCache, getToken, setToken } from './api';
import { fmt, useOnline } from './util';
import { initUploads } from './uploads';
import Auth from './Auth.jsx';
import Files from './Files.jsx';
import Shared from './Shared.jsx';
import Groups from './Groups.jsx';
import Offline from './Offline.jsx';
import Activity from './Activity.jsx';
import Public from './Public.jsx';
import UploadTray from './UploadTray.jsx';

const NAV = [
  ['files', '📁', 'Files'],
  ['shared', '📥', 'Shared'],
  ['groups', '👥', 'Groups'],
  ['offline', '📴', 'Offline'],
  ['activity', '🕑', 'Activity'],
];

function Main() {
  const online = useOnline();
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('fd_user')); } catch { return null; }
  });
  const [ready, setReady] = useState(!getToken() || !!user);
  const [tab, setTab] = useState('files');
  const [unread, setUnread] = useState(0);

  const refreshUser = useCallback(
    () =>
      api('/api/me')
        .then((d) => { setUser(d.user); localStorage.setItem('fd_user', JSON.stringify(d.user)); })
        .catch((e) => {
          // Only log out if the server says the login is invalid, not when merely offline.
          if (e instanceof TypeError || !navigator.onLine) return;
          setToken(null); setUser(null);
        })
        .finally(() => setReady(true)),
    []
  );

  const refreshUnread = useCallback(
    () => cachedGet('/api/files').then(({ data }) => setUnread(data.shared.filter((f) => f.is_new).length)).catch(() => {}),
    []
  );

  useEffect(() => { if (getToken()) refreshUser(); }, []);
  useEffect(() => {
    if (!user) return;
    initUploads();
    refreshUnread();
    const t = setInterval(() => navigator.onLine && refreshUnread(), 45000);
    window.addEventListener('focus', refreshUnread);
    return () => { clearInterval(t); window.removeEventListener('focus', refreshUnread); };
  }, [!!user]);

  const logout = () => {
    setToken(null); setUser(null); clearCache();
    localStorage.removeItem('fd_user');
  };

  if (!ready) return <div className="center muted">Loading...</div>;
  if (!user) return <Auth onAuth={(token, u) => { setToken(token); setUser(u); localStorage.setItem('fd_user', JSON.stringify(u)); }} />;

  const pct = Math.min(100, (user.used / user.quota) * 100);

  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand logo">FileDrop</div>
        {NAV.map(([k, ico, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); if (k === 'shared') refreshUnread(); }}>
            <span className="ico">{ico}</span><span>{label}</span>
            {k === 'shared' && unread > 0 && <span className="badge">{unread}</span>}
          </button>
        ))}
        <div className="me">
          <div className="meta">{user.name}</div>
          <div className="meta">{fmt(user.used)} of {fmt(user.quota)}</div>
          <div className="bar"><div style={{ width: pct + '%' }} /></div>
          <button className="ghost small" onClick={logout}>Log out</button>
        </div>
      </nav>

      <div className="content">
        <header className="mobile-head">
          <h1 className="logo">FileDrop</h1>
          <button className="ghost small" onClick={logout}>Log out</button>
        </header>

        {!online && <div className="banner off">You are offline. Uploads will queue and send when you reconnect.</div>}

        <div className="card meter mobile-head">
          <div className="meta">{fmt(user.used)} of {fmt(user.quota)} used</div>
          <div className="bar"><div style={{ width: pct + '%' }} /></div>
        </div>

        <h2 className="title">{NAV.find((n) => n[0] === tab)[2]}</h2>
        {tab === 'files' && <Files refreshUser={refreshUser} />}
        {tab === 'shared' && <Shared onSeen={refreshUnread} />}
        {tab === 'groups' && <Groups />}
        {tab === 'offline' && <Offline />}
        {tab === 'activity' && <Activity />}
      </div>
      <UploadTray />
    </div>
  );
}

export default function App() {
  return (
    <>
      <div className="orb o1" /><div className="orb o2" />
      {location.pathname.startsWith('/s/') ? <Public token={location.pathname.split('/')[2]} /> : <Main />}
    </>
  );
}
