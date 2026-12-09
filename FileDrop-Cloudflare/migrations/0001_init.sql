CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  quota INTEGER NOT NULL DEFAULT 5368709120,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  type TEXT,
  r2_key TEXT NOT NULL,
  upload_id TEXT,
  status TEXT NOT NULL DEFAULT 'uploading', -- uploading | ready
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX idx_files_owner ON files(owner_id, status);
CREATE INDEX idx_files_expiry ON files(expires_at);

CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES groups(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL DEFAULT 'member', -- admin | member
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_gm_user ON group_members(user_id);

-- A share gives a single user OR a group access to a file.
CREATE TABLE shares (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files(id),
  user_id TEXT REFERENCES users(id),
  group_id TEXT REFERENCES groups(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_shares_file ON shares(file_id);
CREATE INDEX idx_shares_user ON shares(user_id);
CREATE INDEX idx_shares_group ON shares(group_id);

-- Public links (optional password, expiry, download limit).
CREATE TABLE links (
  token TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES files(id),
  pass_hash TEXT,
  salt TEXT,
  expires_at INTEGER,
  max_downloads INTEGER,
  downloads INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_links_file ON links(file_id);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id TEXT NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_activity_file ON activity(file_id, created_at);
