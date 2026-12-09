import { hashPassword, verifyPassword, signJWT, verifyJWT, randomToken } from './crypto.js';
import { storage } from './storage.js';

const PART_SIZE = 8 * 1024 * 1024; // 8 MB parts (R2 allows up to 10,000 parts => ~80 GB per file)
const DEFAULT_QUOTA = 5 * 1024 ** 3; // 5 GB free
const DAY = 86400000;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' },
  });
const err = (msg, status = 400) => json({ error: msg }, status);
const readBody = (request) => request.json().catch(() => ({}));
const validEmail = (e) => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// ---------- tiny router ----------
const routes = [];
const add = (method, path, handler, auth = true) =>
  routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, auth });

async function authUser(request, env) {
  const h = request.headers.get('authorization') || '';
  const payload = await verifyJWT(h.replace(/^Bearer /, ''), env.JWT_SECRET);
  if (!payload || payload.typ !== 'auth') return null;
  return env.DB.prepare('SELECT id,email,name,quota,used FROM users WHERE id=?').bind(payload.sub).first();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    // Setup check: open /api/health to see which settings the running Worker can actually see (no values are shown).
    if (url.pathname === '/api/health') {
      return json({
        jwtSecret: !!env.JWT_SECRET,
        database: !!env.DB,
        storage: env.BUCKET ? 'r2' : 'b2',
        b2: { keyId: !!env.B2_KEY_ID, appKey: !!env.B2_APP_KEY, endpoint: !!env.B2_ENDPOINT, bucket: !!env.B2_BUCKET },
        namesTheWorkerSees: Object.keys(env).sort(),
      });
    }
    // Clear messages for the most common setup mistakes (instead of a generic "Server error").
    if (!env.JWT_SECRET) return err('Setup incomplete: the JWT_SECRET secret is missing on this Worker', 500);
    if (!env.DB) return err('Setup incomplete: the database binding DB is missing', 500);
    try {
      for (const r of routes) {
        if (r.method !== request.method) continue;
        const m = url.pathname.match(r.re);
        if (!m) continue;
        let user = null;
        if (r.auth) {
          user = await authUser(request, env);
          if (!user) return err('Unauthorized', 401);
        }
        return await r.handler({ request, env, url, params: m.groups || {}, user });
      }
      return err('Not found', 404);
    } catch (e) {
      console.error(e);
      const m = String(e && e.message);
      // Show setup/storage problems; add a DEBUG secret (any value) to see every error while testing.
      if (env.DEBUG || /^(Storage|Missing|Could not)/.test(m)) return err(`Server error: ${m}`, 500);
      return err('Server error', 500);
    }
  },

  // Daily cron: delete expired files and abandoned uploads.
  async scheduled(_event, env) {
    const t = Date.now();
    const expired = await env.DB.prepare(
      `SELECT * FROM files WHERE status='ready' AND expires_at IS NOT NULL AND expires_at < ?`
    ).bind(t).all();
    const stale = await env.DB.prepare(`SELECT * FROM files WHERE status='uploading' AND created_at < ?`)
      .bind(t - DAY).all();
    for (const f of [...expired.results, ...stale.results]) await removeFile(env, f);
  },
};

// ---------- helpers ----------
async function removeFile(env, f) {
  try {
    const st = storage(env);
    if (f.status === 'uploading' && f.upload_id) await st.abort(f.r2_key, f.upload_id);
    else await st.remove(f.r2_key);
  } catch (e) {
    console.error('r2 delete failed', e);
  }
  const stmts = [
    env.DB.prepare('DELETE FROM shares WHERE file_id=?').bind(f.id),
    env.DB.prepare('DELETE FROM links WHERE file_id=?').bind(f.id),
    env.DB.prepare('DELETE FROM activity WHERE file_id=?').bind(f.id),
    env.DB.prepare('DELETE FROM files WHERE id=?').bind(f.id),
  ];
  if (f.status === 'ready')
    stmts.push(env.DB.prepare('UPDATE users SET used = MAX(0, used - ?) WHERE id=?').bind(f.size, f.owner_id));
  await env.DB.batch(stmts);
}

const logActivity = (env, fileId, userId, action) =>
  env.DB.prepare('INSERT INTO activity (file_id,user_id,action,created_at) VALUES (?,?,?,?)')
    .bind(fileId, userId, action, Date.now()).run();

const notExpired = (f) => f && (!f.expires_at || f.expires_at > Date.now());

const ownFile = (env, id, userId) =>
  env.DB.prepare('SELECT * FROM files WHERE id=? AND owner_id=?').bind(id, userId).first();

// A user may access a file if they own it, it was shared with them, or shared with a group they belong to.
async function accessibleFile(env, fileId, userId) {
  const f = await env.DB.prepare(
    `SELECT f.* FROM files f WHERE f.id=? AND f.status='ready' AND (
       f.owner_id=? OR EXISTS (
         SELECT 1 FROM shares s WHERE s.file_id=f.id AND (
           s.user_id=? OR s.group_id IN (SELECT group_id FROM group_members WHERE user_id=?)))
     )`
  ).bind(fileId, userId, userId, userId).first();
  return notExpired(f) ? f : null;
}

const memberRole = async (env, groupId, userId) =>
  (await env.DB.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').bind(groupId, userId).first())?.role;

const issueTicket = (env, payload) => signJWT({ typ: 'dl', ...payload }, env.JWT_SECRET, 120);

// Streams the file from R2 with Range support (resume + video seeking).
async function serveFile(request, env, file) {
  const size = file.size;
  let start = 0, end = size - 1, status = 200;
  const range = request.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m && (m[1] || m[2])) {
      if (m[1] === '') start = Math.max(0, size - parseInt(m[2], 10));
      else {
        start = parseInt(m[1], 10);
        if (m[2]) end = Math.min(end, parseInt(m[2], 10));
      }
      if (start > end || start >= size)
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      status = 206;
    }
  }
  const body = await storage(env).get(file.r2_key, status === 206 ? { offset: start, length: end - start + 1 } : null);
  if (!body) return err('File missing', 404);
  const safeName = encodeURIComponent(file.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const h = new Headers({
    'content-type': file.type || 'application/octet-stream',
    'content-length': String(end - start + 1),
    'accept-ranges': 'bytes',
    'content-disposition': `attachment; filename*=UTF-8''${safeName}`,
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  });
  if (status === 206) h.set('content-range', `bytes ${start}-${end}/${size}`);
  return new Response(body, { status, headers: h });
}

// ---------- auth ----------
add('POST', '/api/auth/register', async ({ request, env }) => {
  const { email, name, password } = await readBody(request);
  if (!validEmail(email) || !name?.trim() || typeof password !== 'string' || password.length < 8)
    return err('Enter your name, a valid email and a password of 8+ characters');
  const e = email.trim().toLowerCase();
  if (await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(e).first()) return err('Email already registered', 409);
  const { hash, salt } = await hashPassword(password);
  const id = crypto.randomUUID();
  const n = name.trim().slice(0, 60);
  await env.DB.prepare('INSERT INTO users (id,email,name,pass_hash,salt,quota,used,created_at) VALUES (?,?,?,?,?,?,0,?)')
    .bind(id, e, n, hash, salt, DEFAULT_QUOTA, Date.now()).run();
  const token = await signJWT({ typ: 'auth', sub: id }, env.JWT_SECRET, 30 * 86400);
  return json({ token, user: { id, email: e, name: n, quota: DEFAULT_QUOTA, used: 0 } });
}, false);

add('POST', '/api/auth/login', async ({ request, env }) => {
  const { email, password } = await readBody(request);
  const u = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(String(email || '').trim().toLowerCase()).first();
  if (!u || !(await verifyPassword(String(password || ''), u.pass_hash, u.salt))) return err('Wrong email or password', 401);
  const token = await signJWT({ typ: 'auth', sub: u.id }, env.JWT_SECRET, 30 * 86400);
  return json({ token, user: { id: u.id, email: u.email, name: u.name, quota: u.quota, used: u.used } });
}, false);

add('GET', '/api/me', ({ user }) => json({ user }));

// ---------- files: chunked upload ----------
add('POST', '/api/files/init', async ({ request, env, user }) => {
  const { name, size, type, expiresDays } = await readBody(request);
  if (!name || !Number.isFinite(size) || size <= 0) return err('Invalid file');
  if (user.used + size > user.quota) return err('Not enough storage left. Delete files or upgrade.', 413);
  if (Math.ceil(size / PART_SIZE) > 10000) return err('File too large (max ~80 GB)');
  const id = crypto.randomUUID();
  const key = `${user.id}/${id}`;
  const st = storage(env);
  const uploadId = await st.create(key, type || 'application/octet-stream');
  const expires = expiresDays > 0 ? Date.now() + expiresDays * DAY : null;
  await env.DB.prepare(
    `INSERT INTO files (id,owner_id,name,size,type,r2_key,upload_id,status,created_at,expires_at) VALUES (?,?,?,?,?,?,?,'uploading',?,?)`
  ).bind(id, user.id, String(name).slice(0, 255), size, type || null, key, uploadId, Date.now(), expires).run();
  return json({ fileId: id, partSize: PART_SIZE, hashParts: st.hashParts });
});

add('PUT', '/api/files/:id/part/:n', async ({ request, env, user, params }) => {
  const f = await ownFile(env, params.id, user.id);
  if (!f || f.status !== 'uploading') return err('Not found', 404);
  const n = parseInt(params.n, 10);
  if (!(n >= 1 && n <= 10000)) return err('Bad part number');
  const etag = await storage(env).part(f.r2_key, f.upload_id, n, await request.arrayBuffer(), request.headers.get('x-part-sha256'));
  return json({ partNumber: n, etag });
});

add('POST', '/api/files/:id/complete', async ({ request, env, user, params }) => {
  const f = await ownFile(env, params.id, user.id);
  if (!f || f.status !== 'uploading') return err('Not found', 404);
  const { parts } = await readBody(request);
  if (!Array.isArray(parts) || !parts.length) return err('No parts');
  const st = storage(env);
  const size = await st.complete(f.r2_key, f.upload_id, parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
  if (user.used + size > user.quota) {
    await st.remove(f.r2_key);
    await env.DB.prepare('DELETE FROM files WHERE id=?').bind(f.id).run();
    return err('Not enough storage left', 413);
  }
  await env.DB.batch([
    env.DB.prepare(`UPDATE files SET status='ready', size=?, upload_id=NULL WHERE id=?`).bind(size, f.id),
    env.DB.prepare('UPDATE users SET used = used + ? WHERE id=?').bind(size, user.id),
  ]);
  await logActivity(env, f.id, user.id, 'upload');
  return json({ id: f.id, name: f.name, size: size });
});

// ---------- files: list / delete / download ----------
add('GET', '/api/files', async ({ env, user }) => {
  const mine = await env.DB.prepare(
    `SELECT f.id,f.name,f.size,f.type,f.created_at,f.expires_at,
       (SELECT COUNT(*) FROM shares WHERE file_id=f.id) + (SELECT COUNT(*) FROM links WHERE file_id=f.id) AS share_count
     FROM files f WHERE f.owner_id=? AND f.status='ready' ORDER BY f.created_at DESC`
  ).bind(user.id).all();
  const shared = await env.DB.prepare(
    `SELECT f.id,f.name,f.size,f.type,f.created_at,f.expires_at,u.name AS owner_name,u.email AS owner_email,
       MAX(CASE WHEN s.user_id=? AND s.seen=0 THEN 1 ELSE 0 END) AS is_new,
       MAX(s.can_reshare) AS can_reshare,
       MAX(s.created_at) AS shared_at,
       (SELECT n.note FROM shares n WHERE n.file_id=f.id AND n.user_id=? ORDER BY n.created_at DESC LIMIT 1) AS note,
       (SELECT su.name FROM shares n JOIN users su ON su.id=n.shared_by WHERE n.file_id=f.id AND n.user_id=? ORDER BY n.created_at DESC LIMIT 1) AS shared_by_name
     FROM files f JOIN shares s ON s.file_id=f.id JOIN users u ON u.id=f.owner_id
     WHERE f.status='ready' AND f.owner_id!=? AND (s.user_id=? OR s.group_id IN (SELECT group_id FROM group_members WHERE user_id=?))
     GROUP BY f.id ORDER BY shared_at DESC`
  ).bind(user.id, user.id, user.id, user.id, user.id, user.id).all();
  const live = (r) => r.filter((f) => !f.expires_at || f.expires_at > Date.now());
  return json({ mine: live(mine.results), shared: live(shared.results) });
});

add('DELETE', '/api/files/:id', async ({ env, user, params }) => {
  const f = await ownFile(env, params.id, user.id);
  if (!f) return err('Not found', 404);
  await removeFile(env, f);
  return json({ ok: true });
});

// Short-lived download ticket => browser downloads straight from /api/dl/:ticket (any size, resumable).
add('POST', '/api/files/:id/ticket', async ({ env, user, params }) => {
  const f = await accessibleFile(env, params.id, user.id);
  if (!f) return err('Not found', 404);
  await logActivity(env, f.id, user.id, 'download');
  await env.DB.prepare('UPDATE shares SET seen=1 WHERE file_id=? AND user_id=?').bind(f.id, user.id).run();
  return json({ url: `/api/dl/${await issueTicket(env, { fid: f.id })}` });
});

add('GET', '/api/dl/:ticket', async ({ request, env, params }) => {
  const p = await verifyJWT(params.ticket, env.JWT_SECRET);
  if (!p || p.typ !== 'dl') return err('Link expired. Please try again.', 401);
  const f = await env.DB.prepare(`SELECT * FROM files WHERE id=? AND status='ready'`).bind(p.fid).first();
  if (!notExpired(f)) return err('File not available', 404);
  return serveFile(request, env, f);
}, false);

// ---------- sharing: people & groups ----------
// A file can be re-shared by its owner, or by anyone the owner allowed ("can reshare").
const mayReshare = async (env, fileId, userId) =>
  !!(await env.DB.prepare(
    `SELECT 1 FROM files f WHERE f.id=? AND f.status='ready' AND (f.owner_id=? OR EXISTS (
       SELECT 1 FROM shares s WHERE s.file_id=f.id AND s.can_reshare=1 AND (
         s.user_id=? OR s.group_id IN (SELECT group_id FROM group_members WHERE user_id=?))))`
  ).bind(fileId, userId, userId, userId).first());

add('POST', '/api/files/:id/share', async ({ request, env, user, params }) => {
  const f = await env.DB.prepare(`SELECT * FROM files WHERE id=? AND status='ready'`).bind(params.id).first();
  if (!notExpired(f) || !(await mayReshare(env, f.id, user.id))) return err('Not found', 404);
  const { email, groupId, note, allowReshare } = await readBody(request);
  const flag = f.owner_id === user.id && allowReshare ? 1 : 0; // only the owner can grant reshare rights
  const msg = note ? String(note).slice(0, 300) : null;

  if (groupId) {
    if (!(await memberRole(env, groupId, user.id))) return err('You are not in that group', 403);
    if (!(await env.DB.prepare('SELECT id FROM shares WHERE file_id=? AND group_id=?').bind(f.id, groupId).first()))
      await env.DB.prepare('INSERT INTO shares (id,file_id,group_id,created_at,can_reshare,seen,note,shared_by) VALUES (?,?,?,?,?,1,?,?)')
        .bind(crypto.randomUUID(), f.id, groupId, Date.now(), flag, msg, user.id).run();
    await logActivity(env, f.id, user.id, 'share');
    return json({ ok: true });
  }

  const target = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(String(email || '').trim().toLowerCase()).first();
  if (!target) return err('No user with that email. Ask them to sign up first.', 404);
  if (target.id === user.id) return err("That's you!");
  if (target.id === f.owner_id) return err('That person owns this file');
  const existing = await env.DB.prepare('SELECT id FROM shares WHERE file_id=? AND user_id=?').bind(f.id, target.id).first();
  if (existing) {
    await env.DB.prepare('UPDATE shares SET can_reshare=MAX(can_reshare,?), note=COALESCE(?,note), seen=0 WHERE id=?')
      .bind(flag, msg, existing.id).run();
  } else {
    await env.DB.prepare('INSERT INTO shares (id,file_id,user_id,created_at,can_reshare,seen,note,shared_by) VALUES (?,?,?,?,?,0,?,?)')
      .bind(crypto.randomUUID(), f.id, target.id, Date.now(), flag, msg, user.id).run();
  }
  await logActivity(env, f.id, user.id, 'share');
  return json({ ok: true });
});

add('GET', '/api/files/:id/shares', async ({ env, user, params }) => {
  const f = await env.DB.prepare(`SELECT * FROM files WHERE id=? AND status='ready'`).bind(params.id).first();
  if (!f || !(await mayReshare(env, f.id, user.id))) return err('Not found', 404);
  const owner = f.owner_id === user.id;
  const only = owner ? '' : ' AND s.shared_by = ?'; // re-sharers only see (and can revoke) their own shares
  const bind = owner ? [f.id] : [f.id, user.id];
  const users = await env.DB.prepare(
    `SELECT s.id AS share_id,u.name,u.email,s.can_reshare FROM shares s JOIN users u ON u.id=s.user_id WHERE s.file_id=?${only}`).bind(...bind).all();
  const groups = await env.DB.prepare(
    `SELECT s.id AS share_id,g.name,s.can_reshare FROM shares s JOIN groups g ON g.id=s.group_id WHERE s.file_id=?${only}`).bind(...bind).all();
  const links = owner
    ? await env.DB.prepare('SELECT token,expires_at,max_downloads,downloads,(pass_hash IS NOT NULL) AS has_password FROM links WHERE file_id=?').bind(f.id).all()
    : { results: [] };
  return json({ owner, users: users.results, groups: groups.results, links: links.results });
});

add('DELETE', '/api/shares/:id', async ({ env, user, params }) => {
  const s = await env.DB.prepare('SELECT s.id FROM shares s JOIN files f ON f.id=s.file_id WHERE s.id=? AND (f.owner_id=? OR s.shared_by=?)')
    .bind(params.id, user.id, user.id).first();
  if (!s) return err('Not found', 404);
  await env.DB.prepare('DELETE FROM shares WHERE id=?').bind(s.id).run();
  return json({ ok: true });
});

// Clears the "New" badge for files shared directly with me.
add('POST', '/api/files/:id/seen', async ({ env, user, params }) => {
  await env.DB.prepare('UPDATE shares SET seen=1 WHERE file_id=? AND user_id=?').bind(params.id, user.id).run();
  return json({ ok: true });
});

add('PATCH', '/api/files/:id', async ({ request, env, user, params }) => {
  const f = await ownFile(env, params.id, user.id);
  if (!f) return err('Not found', 404);
  const { name } = await readBody(request);
  if (!name?.trim()) return err('Name required');
  await env.DB.prepare('UPDATE files SET name=? WHERE id=?').bind(name.trim().slice(0, 255), f.id).run();
  return json({ ok: true });
});

// ---------- sharing: public links ----------
add('POST', '/api/files/:id/link', async ({ request, env, user, params }) => {
  const f = await ownFile(env, params.id, user.id);
  if (!f || f.status !== 'ready') return err('Not found', 404);
  const { password, expiresDays, maxDownloads } = await readBody(request);
  let hash = null, salt = null;
  if (password) ({ hash, salt } = await hashPassword(String(password)));
  const token = randomToken();
  await env.DB.prepare('INSERT INTO links (token,file_id,pass_hash,salt,expires_at,max_downloads,downloads,created_at) VALUES (?,?,?,?,?,?,0,?)')
    .bind(token, f.id, hash, salt, expiresDays > 0 ? Date.now() + expiresDays * DAY : null, maxDownloads > 0 ? maxDownloads : null, Date.now()).run();
  return json({ token });
});

add('DELETE', '/api/links/:token', async ({ env, user, params }) => {
  const l = await env.DB.prepare('SELECT l.token FROM links l JOIN files f ON f.id=l.file_id WHERE l.token=? AND f.owner_id=?')
    .bind(params.token, user.id).first();
  if (!l) return err('Not found', 404);
  await env.DB.prepare('DELETE FROM links WHERE token=?').bind(l.token).run();
  return json({ ok: true });
});

const loadLink = async (env, token) => {
  const l = await env.DB.prepare(
    `SELECT l.*, f.name, f.size, f.status, f.expires_at AS file_expires, u.name AS owner_name
     FROM links l JOIN files f ON f.id=l.file_id JOIN users u ON u.id=f.owner_id WHERE l.token=?`).bind(token).first();
  if (!l || l.status !== 'ready') return null;
  if (l.expires_at && l.expires_at < Date.now()) return null;
  if (l.file_expires && l.file_expires < Date.now()) return null;
  if (l.max_downloads && l.downloads >= l.max_downloads) return null;
  return l;
};

add('GET', '/api/s/:token', async ({ env, params }) => {
  const l = await loadLink(env, params.token);
  if (!l) return err('This link has expired or does not exist', 404);
  return json({ name: l.name, size: l.size, owner: l.owner_name, needsPassword: !!l.pass_hash });
}, false);

add('POST', '/api/s/:token/ticket', async ({ request, env, params }) => {
  const l = await loadLink(env, params.token);
  if (!l) return err('This link has expired or does not exist', 404);
  if (l.pass_hash) {
    const { password } = await readBody(request);
    if (!(await verifyPassword(String(password || ''), l.pass_hash, l.salt))) return err('Wrong password', 401);
  }
  const res = await env.DB.prepare(
    'UPDATE links SET downloads = downloads + 1 WHERE token=? AND (max_downloads IS NULL OR downloads < max_downloads)'
  ).bind(l.token).run();
  if (!res.meta.changes) return err('Download limit reached', 410);
  await logActivity(env, l.file_id, null, 'public-download');
  return json({ url: `/api/dl/${await issueTicket(env, { fid: l.file_id })}` });
}, false);

// ---------- groups ----------
add('POST', '/api/groups', async ({ request, env, user }) => {
  const { name } = await readBody(request);
  if (!name?.trim()) return err('Group name required');
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO groups (id,name,owner_id,created_at) VALUES (?,?,?,?)').bind(id, name.trim().slice(0, 60), user.id, Date.now()),
    env.DB.prepare(`INSERT INTO group_members (group_id,user_id,role,joined_at) VALUES (?,?, 'admin', ?)`).bind(id, user.id, Date.now()),
  ]);
  return json({ id });
});

add('GET', '/api/groups', async ({ env, user }) => {
  const r = await env.DB.prepare(
    `SELECT g.id,g.name,gm.role,(SELECT COUNT(*) FROM group_members WHERE group_id=g.id) AS members
     FROM groups g JOIN group_members gm ON gm.group_id=g.id WHERE gm.user_id=? ORDER BY g.created_at DESC`).bind(user.id).all();
  return json({ groups: r.results });
});

add('GET', '/api/groups/:id', async ({ env, user, params }) => {
  const role = await memberRole(env, params.id, user.id);
  if (!role) return err('Not found', 404);
  const g = await env.DB.prepare('SELECT id,name,owner_id FROM groups WHERE id=?').bind(params.id).first();
  const members = await env.DB.prepare(
    'SELECT u.id,u.name,u.email,gm.role FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=? ORDER BY gm.joined_at').bind(params.id).all();
  const files = await env.DB.prepare(
    `SELECT f.id,f.name,f.size,f.created_at,f.expires_at,u.name AS owner_name FROM shares s JOIN files f ON f.id=s.file_id
     JOIN users u ON u.id=f.owner_id WHERE s.group_id=? AND f.status='ready' ORDER BY f.created_at DESC`).bind(params.id).all();
  return json({ group: g, role, members: members.results, files: files.results.filter(notExpired) });
});

add('POST', '/api/groups/:id/members', async ({ request, env, user, params }) => {
  if ((await memberRole(env, params.id, user.id)) !== 'admin') return err('Only group admins can add members', 403);
  const { email } = await readBody(request);
  const target = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(String(email || '').trim().toLowerCase()).first();
  if (!target) return err('No user with that email. Ask them to sign up first.', 404);
  await env.DB.prepare(`INSERT OR IGNORE INTO group_members (group_id,user_id,role,joined_at) VALUES (?,?, 'member', ?)`)
    .bind(params.id, target.id, Date.now()).run();
  return json({ ok: true });
});

add('DELETE', '/api/groups/:id/members/:uid', async ({ env, user, params }) => {
  const role = await memberRole(env, params.id, user.id);
  if (!role) return err('Not found', 404);
  if (role !== 'admin' && params.uid !== user.id) return err('Only admins can remove others', 403);
  const g = await env.DB.prepare('SELECT owner_id FROM groups WHERE id=?').bind(params.id).first();
  if (g.owner_id === params.uid) return err('The owner cannot leave. Delete the group instead.');
  await env.DB.prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?').bind(params.id, params.uid).run();
  return json({ ok: true });
});

add('DELETE', '/api/groups/:id', async ({ env, user, params }) => {
  const g = await env.DB.prepare('SELECT id FROM groups WHERE id=? AND owner_id=?').bind(params.id, user.id).first();
  if (!g) return err('Only the group owner can delete it', 403);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM shares WHERE group_id=?').bind(g.id),
    env.DB.prepare('DELETE FROM group_members WHERE group_id=?').bind(g.id),
    env.DB.prepare('DELETE FROM groups WHERE id=?').bind(g.id),
  ]);
  return json({ ok: true });
});

// ---------- activity ----------
add('GET', '/api/activity', async ({ env, user }) => {
  const r = await env.DB.prepare(
    `SELECT a.id,a.action,a.created_at,f.name AS file_name,u.name AS actor
     FROM activity a JOIN files f ON f.id=a.file_id LEFT JOIN users u ON u.id=a.user_id
     WHERE f.owner_id=? ORDER BY a.created_at DESC LIMIT 50`).bind(user.id).all();
  return json({ events: r.results });
});
