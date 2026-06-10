// ─── Op types (mirrors backend InboundOp shape) ───────────────────────────────

/** Op types the client can emit */
export type OpType =
  | 'SESSION_START'
  | 'SESSION_SUCCESS'
  | 'SESSION_FAIL'
  | 'TASK_UPDATE'
  | 'TASK_DELETE';

/**
 * A client-originated operation before it is sent to the server.
 * Mirrors the backend InboundOp interface.
 */
export interface Op {
  id: string;
  clientId: string;
  lamport: number;
  type: OpType;
  payload: Record<string, unknown>;
  localCreatedAt: number;
}

/**
 * An op as returned by the server in accepted[] or delta[].
 * Mirrors backend StoredOp — serverSeq is assigned on insert.
 */
export interface ServerOp {
  id: string;
  clientId: string;
  lamport: number;
  type: string;
  payload: Record<string, unknown>;
  localCreatedAt: number;
  serverSeq: number;
  processed: number; // 0 | 1
}

// ─── Session ─────────────────────────────────────────────────────────────────

export type SessionStatus = 'running' | 'success' | 'fail';

export interface Session {
  id: string;
  clientId: string;
  targetMinutes: number;
  startedAt: number;
  endedAt: number | null;
  status: SessionStatus;
  failReason: string | null;
  rewardGranted: boolean;
  notificationSent: boolean;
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
  deleted: boolean;
}

// ─── Subject / Chapter ───────────────────────────────────────────────────────

export interface Chapter {
  id: string;
  subjectId: string;
  title: string;
}

export interface Subject {
  id: string;
  name: string;
  chapters: Chapter[];
}

// ─── Student State ────────────────────────────────────────────────────────────

export interface StudentState {
  studentId: string;
  coins: number;
  streak: number;
  lastFocusDate: string;      // 'YYYY-MM-DD' UTC
  todayFocusMinutes: number;
  tasks: Task[];
  recentSessions: Session[];
}
