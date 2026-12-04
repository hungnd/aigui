import Database from 'better-sqlite3'
import path from 'node:path'
import { DATA_DIR } from './config.js'

export const db = new Database(path.join(DATA_DIR, 'aigui.db'))
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'claude',
  api_key_enc TEXT,
  api_key_hint TEXT,
  model TEXT NOT NULL DEFAULT 'claude-sonnet-5-5',
  bash_enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'chat',          -- chat | task | scheduled
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',        -- idle | running | done | error
  sdk_session_id TEXT,
  schedule_id INTEGER,
  cost_usd REAL NOT NULL DEFAULT 0,
  resume_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id, id);
CREATE TABLE IF NOT EXISTS connectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,                          -- http | sse | stdio
  config_enc TEXT NOT NULL,                    -- encrypted JSON (url, headers, command, args, env)
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, name)
);
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cron TEXT NOT NULL,
  tz TEXT NOT NULL DEFAULT 'UTC',
  prompt TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER,
  last_session_id INTEGER,
  next_run_at INTEGER,
  created_at INTEGER NOT NULL
);
`)

for (const col of ['kiro_key_enc TEXT', 'kiro_key_hint TEXT'])
  try { db.exec(`ALTER TABLE users ADD COLUMN ${col}`) } catch { /* already exists */ }

export const now = () => Date.now()
