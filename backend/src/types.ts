// ─── Lamport / Sync protocol ──────────────────────────────────────────────────

/** An operation as stored in the DB after server assignment */
export interface StoredOp {
  id: string;
  clientId: string;
  lamport: number;
  type: string;
  payload: Record<string, unknown>; // parsed from JSON
  localCreatedAt: number;
  serverSeq: number;
  processed: number; // 0 | 1
}

/** Inbound op from the client (before server assigns serverSeq) */
export interface InboundOp {
  id: string;
  clientId: string;
  lamport: number;
  type: string;
  payload: Record<string, unknown>;
  localCreatedAt: number;
}

/** Payload sent by the client during a sync request */
export interface SyncRequest {
  clientId: string;
  ops: InboundOp[];
  lastServerSeq: number; // last serverSeq the client already has
}

/** Server's response to a sync request */
export interface SyncResponse {
  accepted: StoredOp[];      // newly inserted ops from this request
  delta: StoredOp[];         // ops the client hasn't seen (serverSeq > lastServerSeq), excl. accepted
  serverLamport: number;
}

// ─── Session ─────────────────────────────────────────────────────────────────

/** String values written directly to the DB by applyOp */
export type SessionStatus = 'running' | 'success' | 'fail';

export interface Session {
  id: string;
  clientId: string;
  targetMinutes: number;
  startedAt: number;       // Unix ms
  endedAt: number | null;
  status: SessionStatus;
  failReason: string | null;
  rewardGranted: number;   // 0 | 1 (SQLite boolean)
  notificationSent: number; // 0 | 1
}

// ─── Task ────────────────────────────────────────────────────────────────────

export type TaskStatus = 'not_started' | 'in_progress' | 'done';

export interface Task {
  id: string;
  subjectId: string;
  chapterId: string;
  title: string;
  status: TaskStatus;
  lamport: number;
  updatedBy: string;
  deleted: number; // 0 | 1 (SQLite boolean)
}

// ─── Subject / Chapter (seed shapes) ─────────────────────────────────────────

export interface Subject {
  id: string;
  name: string;
  chapters: Chapter[];
}

export interface Chapter {
  id: string;
  subjectId: string;
  title: string;
}

// ─── Student State ────────────────────────────────────────────────────────────

export interface StudentState {
  studentId: string;
  coins: number;
  streak: number;
  lastFocusDate: string;    // ISO date string e.g. '2024-06-10'
  todayFocusMinutes: number;
  tasks: Task[];
  recentSessions: Session[];
}

// ─── Webhook ─────────────────────────────────────────────────────────────────

export interface WebhookTestPayload {
  sessionId: string;
  message: string;
  studentId: string;
}
