import { v4 as uuidv4 } from 'uuid';
import type { StudentState, Task, Session } from '../types';

// ─── Seed data (must mirror backend/src/db.ts seed exactly) ──────────────────

const SEED_SUBJECTS = [
  { id: 'subj_math',    name: 'Math'    },
  { id: 'subj_science', name: 'Science' },
  { id: 'subj_history', name: 'History' },
];

function buildSeedTasks(): Task[] {
  const tasks: Task[] = [];
  for (const subj of SEED_SUBJECTS) {
    for (let ci = 1; ci <= 2; ci++) {
      const chapterId    = `${subj.id}_ch${ci}`;
      const chapterTitle = `${subj.name} Chapter ${ci}`;
      for (let ti = 1; ti <= 3; ti++) {
        tasks.push({
          id:        uuidv4(),          // stable only after first save; re-seeded on fresh tab
          subjectId: subj.id,
          chapterId,
          title:     `${chapterTitle} — Task ${ti}`,
          status:    'not_started',
          lamport:   0,
          updatedBy: 'seed',
          deleted:   false,
        });
      }
    }
  }
  return tasks;
}

function buildDefaultState(): StudentState {
  return {
    studentId:          'student_001',
    coins:              0,
    streak:             0,
    lastFocusDate:      '',
    todayFocusMinutes:  0,
    tasks:              buildSeedTasks(),
    recentSessions:     [],
  };
}

// ─── Client ID ───────────────────────────────────────────────────────────────

const CLIENT_ID_KEY = 'alcovia_client_id';

/**
 * Resolves this tab's clientId:
 *   1. URL query param ?clientId=device_A  (highest priority, enables multi-tab testing)
 *   2. localStorage 'alcovia_client_id'
 *   3. Generate a new UUID and persist it
 */
export function getClientId(): string {
  // 1. URL override
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('clientId');
  if (fromUrl) return fromUrl;

  // 2. Persisted value
  const stored = localStorage.getItem(CLIENT_ID_KEY);
  if (stored) return stored;

  // 3. Generate and persist
  const fresh = uuidv4();
  localStorage.setItem(CLIENT_ID_KEY, fresh);
  return fresh;
}

// ─── Namespaced key helper ────────────────────────────────────────────────────

/**
 * Returns the localStorage key for a given logical key under the current clientId.
 * Format: `alcovia_${clientId}_${key}`
 */
function ns(key: string): string {
  return `alcovia_${getClientId()}_${key}`;
}

// ─── Low-level get / set helpers ─────────────────────────────────────────────

function lsGet<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(ns(key));
    return raw !== null ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function lsSet<T>(key: string, value: T): void {
  localStorage.setItem(ns(key), JSON.stringify(value));
}

// ─── Lamport clock ────────────────────────────────────────────────────────────

const LAMPORT_KEY = 'lamport';

/** Returns the current local Lamport clock value (default 0). */
export function getLamport(): number {
  return lsGet<number>(LAMPORT_KEY) ?? 0;
}

/** Persists the given Lamport clock value. */
export function setLamport(value: number): void {
  lsSet(LAMPORT_KEY, value);
}

/**
 * Increments the local Lamport clock, persists it, and returns the new value.
 * Call this when creating a new op.
 */
export function tickLamport(): number {
  const next = getLamport() + 1;
  setLamport(next);
  return next;
}

// ─── Student state ────────────────────────────────────────────────────────────

const STATE_KEY = 'state';

/**
 * Returns the full local StudentState.
 * On first run (nothing persisted yet) returns the seeded default that mirrors
 * the backend seed: 3 subjects × 2 chapters × 3 tasks, all 'not_started'.
 */
export function getLocalState(): StudentState {
  const persisted = lsGet<StudentState>(STATE_KEY);
  const defaults = buildDefaultState();
  if (!persisted) return defaults;
  return { ...defaults, ...persisted };
}

/** Persists the full StudentState. */
export function saveLocalState(state: StudentState): void {
  lsSet(STATE_KEY, state);
}

// ─── Server sequence cursor ───────────────────────────────────────────────────

const LAST_SERVER_SEQ_KEY = 'lastServerSeq';

/** Returns the last serverSeq the client has successfully received (default 0). */
export function getLastServerSeq(): number {
  return lsGet<number>(LAST_SERVER_SEQ_KEY) ?? 0;
}

/** Persists the last known serverSeq after a successful sync. */
export function setLastServerSeq(seq: number): void {
  lsSet(LAST_SERVER_SEQ_KEY, seq);
}
