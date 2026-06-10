import { Router, Request, Response } from 'express';
import { db, getStudentState, getServerLamport } from '../db';
import type { Task } from '../types';

export const stateRouter = Router();

// ─── Progress computation ─────────────────────────────────────────────────────

interface ChapterProgress {
  chapterId: string;
  total: number;
  done: number;
  progress: number; // 0–1
}

interface SubjectProgress {
  subjectId: string;
  chapters: ChapterProgress[];
  progress: number; // average of chapter progress values, 0–1
}

/**
 * Computes per-chapter and per-subject completion ratios from the tasks table.
 *
 * chapterProgress = done tasks / total non-deleted tasks in that chapter
 * subjectProgress = average of its chapters' progress values
 */
function computeProgress(): SubjectProgress[] {
  // Fetch all non-deleted tasks
  const tasks = db
    .prepare(`SELECT subjectId, chapterId, status FROM tasks WHERE deleted = 0`)
    .all() as Pick<Task, 'subjectId' | 'chapterId' | 'status'>[];

  // Group by subjectId → chapterId
  const subjectMap = new Map<string, Map<string, { total: number; done: number }>>();

  for (const t of tasks) {
    if (!subjectMap.has(t.subjectId)) {
      subjectMap.set(t.subjectId, new Map());
    }
    const chapterMap = subjectMap.get(t.subjectId)!;

    if (!chapterMap.has(t.chapterId)) {
      chapterMap.set(t.chapterId, { total: 0, done: 0 });
    }
    const bucket = chapterMap.get(t.chapterId)!;
    bucket.total += 1;
    if (t.status === 'done') bucket.done += 1;
  }

  const result: SubjectProgress[] = [];

  for (const [subjectId, chapterMap] of subjectMap) {
    const chapters: ChapterProgress[] = [];

    for (const [chapterId, { total, done }] of chapterMap) {
      const progress = total > 0 ? done / total : 0;
      chapters.push({ chapterId, total, done, progress });
    }

    const subjectProgress =
      chapters.length > 0
        ? chapters.reduce((sum, c) => sum + c.progress, 0) / chapters.length
        : 0;

    result.push({
      subjectId,
      chapters,
      progress: Math.round(subjectProgress * 1000) / 1000, // 3 decimal places
    });
  }

  return result;
}

// ─── GET /api/state ───────────────────────────────────────────────────────────

/**
 * Returns the full StudentState snapshot for student_001, enriched with
 * computed subject/chapter progress ratios and the current server Lamport clock.
 */
stateRouter.get('/', (_req: Request, res: Response) => {
  try {
    const state = getStudentState();
    const serverLamport = getServerLamport();
    const subjectProgress = computeProgress();

    return res.json({
      ok: true,
      state,
      subjectProgress,
      serverLamport,
    });
  } catch (err) {
    console.error('[state] Failed to read student state:', err);
    return res.status(500).json({ ok: false, error: 'Could not load state' });
  }
});
