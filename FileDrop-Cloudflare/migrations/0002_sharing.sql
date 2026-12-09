-- Sharing controls: reshare permission, "new" badge, a note from the sender, and who shared it.
ALTER TABLE shares ADD COLUMN can_reshare INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN seen INTEGER NOT NULL DEFAULT 1;
ALTER TABLE shares ADD COLUMN note TEXT;
ALTER TABLE shares ADD COLUMN shared_by TEXT;
