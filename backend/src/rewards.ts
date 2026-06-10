import { db } from './db';
import type { Session } from './types';

// ─── Config ───────────────────────────────────────────────────────────────────

const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL ?? '';

// ─── Date helpers ─────────────────────────────────────────────────────────────

/** Returns today's UTC date as YYYY-MM-DD */
function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Returns yesterday's UTC date as YYYY-MM-DD */
function yesterdayUTC(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// ─── fireN8nWebhook ───────────────────────────────────────────────────────────

/**
 * POSTs a session-success notification to the n8n webhook.
 *
 * Idempotency: sets notificationSent = 1 before the HTTP call so that
 * a crashed/retried run never double-fires. If n8n is not yet configured
 * (URL is empty or the call fails) the error is swallowed — no retry loops.
 */
export async function fireN8nWebhook(sessionId: string): Promise<void> {
  const session = db
    .prepare(`SELECT * FROM sessions WHERE id = ?`)
    .get(sessionId) as Session | undefined;

  // Idempotency check #2 — already sent
  if (!session || session.notificationSent) {
    return;
  }

  // Mark sent immediately — before the HTTP call — so a crash mid-flight
  // won't cause a retry loop. (Flag intentionally set even if URL is empty.)
  db.prepare(`UPDATE sessions SET notificationSent = 1 WHERE id = ?`).run(sessionId);

  if (!N8N_WEBHOOK_URL) {
    console.warn('[webhook] N8N_WEBHOOK_URL not configured — skipping notification');
    return;
  }

  // Fetch up-to-date student state for the notification body
  const state = db
    .prepare(`SELECT coins, streak FROM student_state WHERE studentId = 'student_001'`)
    .get() as { coins: number; streak: number } | undefined;

  const currentStreak = state?.streak ?? 0;
  const totalCoins    = state?.coins  ?? 0;
  const coinsEarned   = 50;

  const body = {
    sessionId,
    studentId: 'student_001',
    streak: currentStreak,
    coinsEarned,
    totalCoins,
    message: `Focus session complete! Streak now ${currentStreak} days, +${coinsEarned} coins.`,
    event: 'SESSION_SUCCESS',
  };

  try {
    const res = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      console.error(`[webhook] n8n responded with ${res.status} for session ${sessionId}`);
    } else {
      console.log(`[webhook] Notification fired for session ${sessionId} (streak=${currentStreak})`);
    }
  } catch (err) {
    // Network error / n8n not reachable — log and move on
    console.error(`[webhook] Failed to reach n8n for session ${sessionId}:`, err);
  }
}

// ─── grantReward ─────────────────────────────────────────────────────────────

/**
 * Awards coins, updates streak, and fires the n8n webhook for a successfully
 * completed focus session.
 *
 * Fully idempotent: safe to call multiple times for the same sessionId.
 */
export function grantReward(sessionId: string): void {
  // ── Step 1: fetch and validate session ────────────────────────────────────
  const session = db
    .prepare(`SELECT * FROM sessions WHERE id = ?`)
    .get(sessionId) as Session | undefined;

  if (!session) {
    console.warn(`[reward] Session ${sessionId} not found`);
    return;
  }

  if (session.status !== 'success') {
    console.warn(`[reward] Session ${sessionId} status is '${session.status}', skipping`);
    return;
  }

  // ── Step 2: idempotency check #1 — already rewarded ──────────────────────
  if (session.rewardGranted) {
    console.log(`[reward] Session ${sessionId} already rewarded — skipping`);
    return;
  }

  // ── Step 3: transactional reward grant ───────────────────────────────────
  const today     = todayUTC();
  const yesterday = yesterdayUTC();
  const coins     = 50;

  const doGrant = db.transaction(() => {
    // (a) Mark rewardGranted immediately — prevents double grants on concurrent calls
    db.prepare(`UPDATE sessions SET rewardGranted = 1 WHERE id = ?`).run(sessionId);

    // (b) Fetch current student state inside the transaction
    const row = db
      .prepare(`SELECT coins, streak, lastFocusDate, todayFocusMinutes FROM student_state WHERE studentId = 'student_001'`)
      .get() as {
        coins: number;
        streak: number;
        lastFocusDate: string;
        todayFocusMinutes: number;
      };

    // (c) Calculate new streak
    let newStreak: number;
    if (row.lastFocusDate === yesterday) {
      newStreak = row.streak + 1;        // consecutive day — extend streak
    } else if (row.lastFocusDate === today) {
      newStreak = row.streak;            // already counted today — leave unchanged
    } else {
      newStreak = 1;                     // gap or first ever — reset to 1
    }

    // durationMinutes comes from the SESSION_SUCCESS op payload, stored in
    // the sessions table as part of the processed pipeline; fall back to 0.
    const durationMinutes = (session.targetMinutes ?? 0);

    // (d) Write updated student state
    db.prepare(`
      UPDATE student_state
      SET
        coins             = coins + @coins,
        streak            = @newStreak,
        lastFocusDate     = @today,
        todayFocusMinutes = todayFocusMinutes + @durationMinutes
      WHERE studentId = 'student_001'
    `).run({ coins, newStreak, today, durationMinutes });

    console.log(
      `[reward] Granted for session ${sessionId}:` +
      ` +${coins} coins, streak=${newStreak}, date=${today}`
    );
  });

  doGrant();

  // ── Step 4: fire webhook asynchronously — don't block sync response ───────
  // We intentionally do NOT await so the sync HTTP response returns immediately.
  fireN8nWebhook(sessionId).catch((err) => {
    console.error(`[reward] Unexpected error in fireN8nWebhook:`, err);
  });
}
