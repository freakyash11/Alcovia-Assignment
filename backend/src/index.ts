import 'dotenv/config'; // must be first — loads .env before any other module reads process.env
import express, { Request, Response } from 'express';
import cors from 'cors';
import { syncRouter } from './routes/sync';
import { stateRouter } from './routes/state';
import type { WebhookTestPayload } from './types';

const app  = express();
const PORT = Number(process.env.PORT ?? 3001);

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// ─── Routes ──────────────────────────────────────────────────────────────────
app.use('/api/sync',  syncRouter);
app.use('/api/state', stateRouter);

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ─── Webhook test (mock WhatsApp notification sink) ───────────────────────────
/**
 * POST /api/webhook-test
 * Body: { sessionId, message, studentId }
 * Simulates WhatsApp notification delivery for dev/testing.
 */
app.post('/api/webhook-test', (req: Request, res: Response) => {
  const { sessionId, message, studentId } = req.body as WebhookTestPayload;

  const timestamp = new Date().toISOString();
  console.log(
    `[webhook-test] ${timestamp}` +
    `\n  studentId : ${studentId}` +
    `\n  sessionId : ${sessionId}` +
    `\n  message   : ${message}`
  );

  res.json({ received: true, sessionId });
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Backend running on :${PORT}`);
});

export default app;
