import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import type { StoredOp, StudentState, Task, Session } from './types';

// ─── DB path ─────────────────────────────────────────────────────────────────

const DATA_DIR = path.resolve(__dirname, '../../data');
const DB_PATH  = path.join(DATA_DIR, 'alcovia.db');

// Ensure the data directory exists before opening the file
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new Database(DB_PATH);

// Performance pragmas
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

// ─── Schema ───────────────────────────────────────────────────────────────────

db.exec(`
  -- ── Operations (Lamport-ordered CRDT log) ─────────────────────────────────
  CREATE TABLE IF NOT EXISTS ops (
    id              TEXT    PRIMARY KEY,
    clientId        TEXT    NOT NULL,
    lamport         INTEGER NOT NULL,
    type            TEXT    NOT NULL,
    payload         TEXT    NOT NULL,   -- JSON stringified
    localCreatedAt  INTEGER NOT NULL,
    serverSeq       INTEGER,            -- assigned on insert (ROWID alias)
    processed       INTEGER DEFAULT 0
  );

  -- ── Sessions ───────────────────────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS sessions (
    id                TEXT    PRIMARY KEY,
    clientId          TEXT,
    targetMinutes     INTEGER,
    startedAt         INTEGER,
    endedAt           INTEGER,
    status            TEXT,
    failReason        TEXT,
    rewardGranted     INTEGER DEFAULT 0,
    notificationSent  INTEGER DEFAULT 0
  );

  -- ── Tasks ──────────────────────────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT    PRIMARY KEY,
    subjectId   TEXT,
    chapterId   TEXT,
    title       TEXT,
    status      TEXT    DEFAULT 'not_started',
    lamport     INTEGER DEFAULT 0,
    updatedBy   TEXT,
    deleted     INTEGER DEFAULT 0
  );

  -- ── Student state (single-row, keyed by studentId) ─────────────────────────
  CREATE TABLE IF NOT EXISTS student_state (
    studentId           TEXT    PRIMARY KEY,
    coins               INTEGER DEFAULT 0,
    streak              INTEGER DEFAULT 0,
    lastFocusDate       TEXT    DEFAULT '',
    todayFocusMinutes   INTEGER DEFAULT 0
  );

  -- ── Server Lamport clock ───────────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS server_lamport (
    id    INTEGER PRIMARY KEY DEFAULT 1,
    value INTEGER DEFAULT 0
  );
`);

// ─── Seed ─────────────────────────────────────────────────────────────────────

function seed(): void {
  const alreadySeeded = (
    db.prepare(`SELECT COUNT(*) as c FROM student_state`).get() as { c: number }
  ).c > 0;

  if (alreadySeeded) return;

  console.log('[db] Seeding database…');

  // Server lamport bootstrap
  db.prepare(`INSERT OR IGNORE INTO server_lamport (id, value) VALUES (1, 0)`).run();

  // Student state
  db.prepare(`
    INSERT OR IGNORE INTO student_state
      (studentId, coins, streak, lastFocusDate, todayFocusMinutes)
    VALUES
      ('student_001', 0, 0, '', 0)
  `).run();

  // Subjects, chapters, tasks
  const subjects = [
    { id: 'subj_math',    name: 'Math'    },
    { id: 'subj_science', name: 'Science' },
    { id: 'subj_history', name: 'History' },
  ];

  const insertTask = db.prepare(`
    INSERT OR IGNORE INTO tasks (id, subjectId, chapterId, title, status, lamport, updatedBy, deleted)
    VALUES (@id, @subjectId, @chapterId, @title, 'not_started', 0, 'seed', 0)
  `);

  const seedAll = db.transaction(() => {
    for (const subj of subjects) {
      for (let ci = 1; ci <= 2; ci++) {
        const chapterId = `${subj.id}_ch${ci}`;
        const chapterTitle = `${subj.name} Chapter ${ci}`;

        for (let ti = 1; ti <= 3; ti++) {
          insertTask.run({
            id: uuidv4(),
            subjectId: subj.id,
            chapterId,
            title: `${chapterTitle} — Task ${ti}`,
          });
        }
      }
    }
  });

  seedAll();
  console.log('[db] Seed complete: 3 subjects × 2 chapters × 3 tasks = 18 tasks');
}

seed();

// ─── Helper functions ─────────────────────────────────────────────────────────

/** Return the current server Lamport clock value */
export function getServerLamport(): number {
  const row = db
    .prepare(`SELECT value FROM server_lamport WHERE id = 1`)
    .get() as { value: number } | undefined;
  return row?.value ?? 0;
}

/** Atomically increment the server Lamport clock and return the new value */
export function incrementServerLamport(): number {
  db.prepare(`UPDATE server_lamport SET value = value + 1 WHERE id = 1`).run();
  return getServerLamport();
}

/** Return the full student state for 'student_001', joining tasks & sessions */
export function getStudentState(): StudentState {
  const row = db
    .prepare(`SELECT * FROM student_state WHERE studentId = 'student_001'`)
    .get() as {
      studentId: string;
      coins: number;
      streak: number;
      lastFocusDate: string;
      todayFocusMinutes: number;
    };

  const tasks = db
    .prepare(`SELECT * FROM tasks WHERE deleted = 0 ORDER BY subjectId, chapterId, rowid`)
    .all() as Task[];

  const recentSessions = db
    .prepare(
      `SELECT * FROM sessions ORDER BY startedAt DESC LIMIT 10`
    )
    .all() as Session[];

  return {
    studentId: row.studentId,
    coins: row.coins,
    streak: row.streak,
    lastFocusDate: row.lastFocusDate,
    todayFocusMinutes: row.todayFocusMinutes,
    tasks,
    recentSessions,
  };
}

/** Return all ops with serverSeq > the given value, ordered ascending */
export function getOpsSince(serverSeq: number): StoredOp[] {
  const rows = db
    .prepare(
      `SELECT * FROM ops WHERE serverSeq > ? ORDER BY serverSeq ASC`
    )
    .all(serverSeq) as Array<Omit<StoredOp, 'payload'> & { payload: string }>;

  return rows.map((r) => ({
    ...r,
    payload: JSON.parse(r.payload) as Record<string, unknown>,
  }));
}
