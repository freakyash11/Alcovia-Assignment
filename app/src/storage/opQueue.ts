import { v4 as uuidv4 } from 'uuid';
import { getClientId, tickLamport } from './localDB';
import type { Op, OpType } from '../types';

// ─── QueuedOp ────────────────────────────────────────────────────────────────

export interface QueuedOp extends Op {
  synced: boolean;
}

// ─── Storage key ─────────────────────────────────────────────────────────────

/** Returns the namespaced localStorage key for this client's op queue. */
function queueKey(): string {
  // Key format: alcovia_${clientId}_ops
  // We construct it manually here (mirroring localDB's ns()) so opQueue has
  // no runtime dependency on the internal ns() helper.
  return `alcovia_${getClientId()}_ops`;
}

// ─── Raw read / write ─────────────────────────────────────────────────────────

function readQueue(): QueuedOp[] {
  try {
    const raw = localStorage.getItem(queueKey());
    return raw ? (JSON.parse(raw) as QueuedOp[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(ops: QueuedOp[]): void {
  localStorage.setItem(queueKey(), JSON.stringify(ops));
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Returns all queued ops regardless of synced status. */
export function getAllOps(): QueuedOp[] {
  return readQueue();
}

/** Returns only ops that have not yet been acknowledged by the server. */
export function getPendingOps(): QueuedOp[] {
  return readQueue().filter((op) => !op.synced);
}

/**
 * Creates, persists, and returns a new op.
 *
 * The caller supplies everything except `id` and `lamport` — those are
 * generated here so the Lamport clock stays consistent.
 *
 * @param op  Partial op: type, payload. clientId defaults to current tab.
 */
export function enqueueOp(
  op: Omit<Op, 'id' | 'lamport' | 'clientId' | 'localCreatedAt'> & { clientId?: string }
): QueuedOp {
  const clientId = op.clientId ?? getClientId();
  const lamport  = tickLamport();        // increment local clock, persist it

  const full: QueuedOp = {
    id:             uuidv4(),
    clientId,
    lamport,
    type:           op.type as OpType,
    payload:        op.payload,
    localCreatedAt: Date.now(),
    synced:         false,
  };

  const queue = readQueue();
  queue.push(full);
  writeQueue(queue);

  return full;
}

/**
 * Marks a single op as synced=true.
 * Called by the sync engine when the server acknowledges an op.
 */
export function markOpSynced(opId: string): void {
  const queue = readQueue().map((op) =>
    op.id === opId ? { ...op, synced: true } : op
  );
  writeQueue(queue);
}

/**
 * Removes all ops where synced=true.
 * Call this after a successful sync round to keep the queue lean.
 */
export function clearSyncedOps(): void {
  const pending = readQueue().filter((op) => !op.synced);
  writeQueue(pending);
}
