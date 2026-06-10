import { Router, Request, Response } from 'express';
import {
  db,
  getServerLamport,
  incrementServerLamport,
  getOpsSince,
} from '../db';
import { grantReward, fireN8nWebhook } from '../rewards';
import type { InboundOp, StoredOp, SyncRequest, SyncResponse, Task, Session } from '../types';

export const syncRouter = Router();


// ─── applyOp ─────────────────────────────────────────────────────────────────

/**
 * Applies a single stored op to the mutable state tables (sessions, tasks,
 * student_state). Called for every op with processed = 0, in serverSeq order.
 */
function applyOp(op: StoredOp): void {
  const p = op.payload;

  switch (op.type) {

    // ── SESSION_START ─────────────────────────────────────────────────────────
    case 'SESSION_START': {
      const { sessionId, targetMinutes, startedAt, clientId } = p as {
        sessionId: string;
        targetMinutes: number;
        startedAt: number;
        clientId: string;
      };

      db.prepare(`
        INSERT INTO sessions
          (id, clientId, targetMinutes, startedAt, endedAt, status,
           failReason, rewardGranted, notificationSent)
        VALUES
          (@id, @clientId, @targetMinutes, @startedAt, NULL, 'running',
           NULL, 0, 0)
        ON CONFLICT(id) DO UPDATE SET
          clientId      = excluded.clientId,
          targetMinutes = excluded.targetMinutes,
          startedAt     = excluded.startedAt,
          status        = CASE WHEN status = 'running' THEN 'running' ELSE status END
      `).run({ id: sessionId, clientId, targetMinutes, startedAt });

      console.log(`[applyOp] SESSION_START  → session ${sessionId}`);
      break;
    }

    // ── SESSION_SUCCESS ───────────────────────────────────────────────────────
    case 'SESSION_SUCCESS': {
      const { sessionId, endedAt, durationMinutes } = p as {
        sessionId: string;
        endedAt: number;
        durationMinutes: number;
      };

      const existing = db
        .prepare(`SELECT status, rewardGranted FROM sessions WHERE id = ?`)
        .get(sessionId) as Pick<Session, 'status' | 'rewardGranted'> | undefined;

      // Only apply if the session exists and is still running
      if (!existing || existing.status !== 'running') {
        console.log(`[applyOp] SESSION_SUCCESS skipped — session ${sessionId} not running`);
        break;
      }

      db.prepare(`
        UPDATE sessions
        SET status = 'success', endedAt = @endedAt
        WHERE id = @id
      `).run({ id: sessionId, endedAt });

      // Update todayFocusMinutes on student_state
      db.prepare(`
        UPDATE student_state
        SET todayFocusMinutes = todayFocusMinutes + @mins
        WHERE studentId = 'student_001'
      `).run({ mins: durationMinutes ?? 0 });

      grantReward(sessionId);
      console.log(`[applyOp] SESSION_SUCCESS → session ${sessionId}`);
      break;
    }

    // ── SESSION_FAIL ──────────────────────────────────────────────────────────
    case 'SESSION_FAIL': {
      const { sessionId, endedAt, failReason } = p as {
        sessionId: string;
        endedAt: number;
        failReason: string;
      };

      const existing = db
        .prepare(`SELECT status FROM sessions WHERE id = ?`)
        .get(sessionId) as Pick<Session, 'status'> | undefined;

      if (!existing || existing.status !== 'running') {
        console.log(`[applyOp] SESSION_FAIL skipped — session ${sessionId} not running`);
        break;
      }

      db.prepare(`
        UPDATE sessions
        SET status = 'fail', failReason = @failReason, endedAt = @endedAt
        WHERE id = @id
      `).run({ id: sessionId, failReason: failReason ?? null, endedAt });

      console.log(`[applyOp] SESSION_FAIL   → session ${sessionId} (${failReason})`);
      break;
    }

    // ── TASK_UPDATE ───────────────────────────────────────────────────────────
    case 'TASK_UPDATE': {
      const { taskId, status, lamport, clientId } = p as {
        taskId: string;
        status: string;
        lamport: number;
        clientId: string;
      };

      const existing = db
        .prepare(`SELECT id, lamport, deleted FROM tasks WHERE id = ?`)
        .get(taskId) as Pick<Task, 'id' | 'lamport' | 'deleted'> | undefined;

      if (!existing) {
        // Task doesn't exist yet — insert it
        db.prepare(`
          INSERT INTO tasks (id, subjectId, chapterId, title, status, lamport, updatedBy, deleted)
          VALUES (@taskId, '', '', '', @status, @lamport, @clientId, 0)
        `).run({ taskId, status, lamport, clientId });
        console.log(`[applyOp] TASK_UPDATE   → inserted task ${taskId}`);
        break;
      }

      // CONFLICT RULE: incoming lamport must be strictly greater than stored
      if (lamport <= existing.lamport) {
        console.log(
          `[applyOp] TASK_UPDATE skipped — task ${taskId} lamport ${lamport} ≤ stored ${existing.lamport}`
        );
        break;
      }

      // TOMBSTONE RULE: if task is deleted, honour the tombstone — ignore status
      if (existing.deleted) {
        // Still update the lamport so future conflict checks work correctly
        db.prepare(`
          UPDATE tasks SET lamport = @lamport, updatedBy = @clientId WHERE id = @taskId
        `).run({ taskId, lamport, clientId });
        console.log(`[applyOp] TASK_UPDATE skipped status — task ${taskId} is tombstoned`);
        break;
      }

      db.prepare(`
        UPDATE tasks
        SET status = @status, lamport = @lamport, updatedBy = @clientId
        WHERE id = @taskId
      `).run({ taskId, status, lamport, clientId });

      console.log(`[applyOp] TASK_UPDATE   → task ${taskId} → ${status} (lamport ${lamport})`);
      break;
    }

    // ── TASK_DELETE ───────────────────────────────────────────────────────────
    case 'TASK_DELETE': {
      const { taskId, lamport, clientId } = p as {
        taskId: string;
        lamport: number;
        clientId: string;
      };

      // DELETE WINS: set deleted regardless of lamport comparison.
      // Record the deletion lamport so future TASK_UPDATEs can detect the tombstone.
      db.prepare(`
        UPDATE tasks
        SET deleted = 1, lamport = @lamport, updatedBy = @clientId
        WHERE id = @taskId
      `).run({ taskId, lamport, clientId });

      console.log(`[applyOp] TASK_DELETE   → task ${taskId} (lamport ${lamport})`);
      break;
    }

    default:
      console.warn(`[applyOp] Unknown op type: ${op.type}`);
  }
}

// ─── POST /api/sync ───────────────────────────────────────────────────────────

syncRouter.post('/', (req: Request, res: Response) => {
  const body = req.body as SyncRequest;

  if (!body.clientId || !Array.isArray(body.ops)) {
    return res.status(400).json({ error: 'clientId and ops[] are required' });
  }

  const { clientId, ops, lastServerSeq = 0 } = body;

  // Sort ops by lamport ASC before processing
  const sorted = [...ops].sort((a, b) => a.lamport - b.lamport);

  // ── Step 1: insert new ops, advance Lamport clock per-op ──────────────────

  const checkExists = db.prepare(`SELECT id FROM ops WHERE id = ?`);

  const insertOp = db.prepare(`
    INSERT INTO ops
      (id, clientId, lamport, type, payload, localCreatedAt, processed)
    VALUES
      (@id, @clientId, @lamport, @type, @payload, @localCreatedAt, 0)
  `);

  const updateServerSeq = db.prepare(`UPDATE ops SET serverSeq = ? WHERE id = ?`);

  const acceptedIds = new Set<string>();

  const insertAll = db.transaction((inbound: InboundOp[]) => {
    for (const op of inbound) {
      // (a) idempotency check
      const exists = checkExists.get(op.id);
      if (exists) continue;

      // (b) advance server Lamport: max(current, op.lamport) + 1
      const current = getServerLamport();
      if (op.lamport >= current) {
        db.prepare(`UPDATE server_lamport SET value = ? WHERE id = 1`).run(op.lamport);
      }
      incrementServerLamport();

      // (c) insert — ROWID auto-increment becomes serverSeq
      const info = insertOp.run({
        id:             op.id,
        clientId:       op.clientId ?? clientId,
        lamport:        op.lamport,
        type:           op.type,
        payload:        JSON.stringify(op.payload),
        localCreatedAt: op.localCreatedAt,
      });

      // Update serverSeq explicitly since SQLite only populates INTEGER PRIMARY KEY automatically
      updateServerSeq.run(info.lastInsertRowid, op.id);

      acceptedIds.add(op.id);
    }
  });

  try {
    insertAll(sorted);
  } catch (err) {
    console.error('[sync] Insert transaction failed:', err);
    return res.status(500).json({ error: 'Failed to store ops' });
  }

  // ── Step 2: process all unprocessed ops in serverSeq order ────────────────

  const unprocessed = db
    .prepare(`SELECT * FROM ops WHERE processed = 0 ORDER BY serverSeq ASC`)
    .all() as Array<Omit<StoredOp, 'payload'> & { payload: string }>;

  const markProcessed = db.prepare(
    `UPDATE ops SET processed = 1 WHERE id = ?`
  );

  const processAll = db.transaction(
    (rows: Array<Omit<StoredOp, 'payload'> & { payload: string }>) => {
      for (const row of rows) {
        const op: StoredOp = {
          ...row,
          payload: JSON.parse(row.payload) as Record<string, unknown>,
        };
        applyOp(op);
        markProcessed.run(op.id);
      }
    }
  );

  try {
    processAll(unprocessed);
  } catch (err) {
    console.error('[sync] Process transaction failed:', err);
    return res.status(500).json({ error: 'Failed to process ops' });
  }

  // ── Step 3: build response ─────────────────────────────────────────────────

  // All ops with serverSeq > lastServerSeq
  const allSince = getOpsSince(lastServerSeq);

  // Split into: accepted (from this request) vs delta (already existed on server)
  const accepted = allSince.filter((op) => acceptedIds.has(op.id));
  const delta    = allSince.filter((op) => !acceptedIds.has(op.id));

  const response: SyncResponse = {
    accepted,
    delta,
    serverLamport: getServerLamport(),
  };

  return res.json(response);
});

// ─── POST /api/notify-test ────────────────────────────────────────────────────

/**
 * Dev-only endpoint: resets notificationSent for a session then re-fires
 * the n8n webhook. Useful for testing the WhatsApp notification flow without
 * completing a real focus session.
 *
 * Body: { sessionId: string }
 */
syncRouter.post('/notify-test', async (req: Request, res: Response) => {
  const { sessionId } = req.body as { sessionId?: string };

  if (!sessionId) {
    return res.status(400).json({ error: 'sessionId is required' });
  }

  const session = db
    .prepare(`SELECT id FROM sessions WHERE id = ?`)
    .get(sessionId);

  if (!session) {
    return res.status(404).json({ error: `Session '${sessionId}' not found` });
  }

  // Reset the flag so fireN8nWebhook will actually send
  db.prepare(`UPDATE sessions SET notificationSent = 0 WHERE id = ?`).run(sessionId);

  await fireN8nWebhook(sessionId);

  return res.json({ ok: true, sessionId, message: 'Webhook fired (or attempted)' });
});
