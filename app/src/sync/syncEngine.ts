import {
  getClientId,
  getLamport,
  setLamport,
  getLastServerSeq,
  setLastServerSeq,
} from '../storage/localDB';
import {
  getPendingOps,
  markOpSynced,
  clearSyncedOps,
} from '../storage/opQueue';
import type { ServerOp, StudentState, Task, Session, TaskStatus, SessionStatus } from '../types';
import { useStore } from '../store/useStore';
import { apiFetch } from './api';

// ─── applyOpLocally ───────────────────────────────────────────────────────────

/**
 * Applies a server op to the local StudentState snapshot.
 * Mirrors the backend applyOp rules exactly.
 */
function applyOpLocally(op: ServerOp, state: StudentState): StudentState {
  const p = op.payload;

  switch (op.type) {

    case 'SESSION_START': {
      const { sessionId, targetMinutes, startedAt, clientId } = p as {
        sessionId: string; targetMinutes: number; startedAt: number; clientId: string;
      };
      const exists = state.recentSessions.find((s) => s.id === sessionId);
      if (exists) return state; // idempotent

      const newSession: Session = {
        id: sessionId,
        clientId: clientId ?? op.clientId,
        targetMinutes,
        startedAt,
        endedAt: null,
        status: 'running',
        failReason: null,
        rewardGranted: false,
        notificationSent: false,
      };

      return {
        ...state,
        recentSessions: [newSession, ...state.recentSessions].slice(0, 20),
      };
    }

    case 'SESSION_SUCCESS': {
      const { sessionId, endedAt } = p as { sessionId: string; endedAt: number };
      return {
        ...state,
        recentSessions: state.recentSessions.map((s) =>
          s.id === sessionId && s.status === 'running'
            ? { ...s, status: 'success' as SessionStatus, endedAt }
            : s
        ),
      };
    }

    case 'SESSION_FAIL': {
      const { sessionId, endedAt, failReason } = p as {
        sessionId: string; endedAt: number; failReason: string;
      };
      return {
        ...state,
        recentSessions: state.recentSessions.map((s) =>
          s.id === sessionId && s.status === 'running'
            ? { ...s, status: 'fail' as SessionStatus, endedAt, failReason: failReason ?? null }
            : s
        ),
      };
    }

    case 'TASK_UPDATE': {
      const { taskId, status, lamport, clientId } = p as {
        taskId: string; status: TaskStatus; lamport: number; clientId: string;
      };

      const existing = state.tasks.find((t) => t.id === taskId);

      if (!existing) {
        const newTask: Task = {
          id: taskId, subjectId: '', chapterId: '', title: '',
          status, lamport, updatedBy: clientId ?? op.clientId, deleted: false,
        };
        return { ...state, tasks: [...state.tasks, newTask] };
      }

      if (lamport <= existing.lamport) return state;

      if (existing.deleted) {
        return {
          ...state,
          tasks: state.tasks.map((t) =>
            t.id === taskId ? { ...t, lamport, updatedBy: clientId ?? op.clientId } : t
          ),
        };
      }

      return {
        ...state,
        tasks: state.tasks.map((t) =>
          t.id === taskId
            ? { ...t, status, lamport, updatedBy: clientId ?? op.clientId }
            : t
        ),
      };
    }

    case 'TASK_DELETE': {
      const { taskId, lamport, clientId } = p as {
        taskId: string; lamport: number; clientId: string;
      };
      return {
        ...state,
        tasks: state.tasks.map((t) =>
          t.id === taskId
            ? { ...t, deleted: true, lamport, updatedBy: clientId ?? op.clientId }
            : t
        ),
      };
    }

    default:
      console.warn(`[syncEngine] Unknown op type for local apply: ${op.type}`);
      return state;
  }
}

// ─── Main sync function ───────────────────────────────────────────────────────

async function sync(): Promise<{ success: boolean; error?: string }> {
  const store = useStore.getState();

  if (!store.isOnline) {
    return { success: false, error: 'offline' };
  }
  if (store.syncStatus === 'syncing') {
    return { success: false, error: 'already syncing' };
  }

  store.setSyncStatus('syncing');

  try {
    const pendingOps = getPendingOps();

    const response = await apiFetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: getClientId(),
        ops: pendingOps,
        lastServerSeq: getLastServerSeq(),
      }),
    });

    if (!response.ok) {
      throw new Error(`Server responded ${response.status}`);
    }

    const data = await response.json() as {
      accepted: ServerOp[];
      delta: ServerOp[];
      serverLamport: number;
    };

    for (const op of pendingOps) {
      markOpSynced(op.id);
    }
    clearSyncedOps();

    setLamport(Math.max(getLamport(), data.serverLamport));

    const delta = [...(data.delta ?? [])].sort((a, b) => a.serverSeq - b.serverSeq);

    if (delta.length > 0) {
      let localState = useStore.getState().localState;
      for (const op of delta) {
        localState = applyOpLocally(op, localState);
      }
      useStore.getState().setLocalState(localState);
    }

    const allSeqs = [
      ...(data.accepted ?? []).map((o) => o.serverSeq),
      ...(data.delta ?? []).map((o) => o.serverSeq),
    ];
    if (allSeqs.length > 0) {
      setLastServerSeq(Math.max(...allSeqs, getLastServerSeq()));
    }

    try {
      const stateRes = await apiFetch('/api/state');
      if (stateRes.ok) {
        // Prevent overwriting local offline progress if we went offline during the fetch
        if (!useStore.getState().isOnline) return { success: true };

        const stateData = await stateRes.json() as {
          state: StudentState;
          serverLamport: number;
        };
        const serverState: StudentState = {
          ...stateData.state,
          tasks: (stateData.state.tasks ?? []).map((t) => ({
            ...t,
            deleted: Boolean(t.deleted),
          })),
          recentSessions: (stateData.state.recentSessions ?? []).map((s) => ({
            ...s,
            rewardGranted: Boolean(s.rewardGranted),
            notificationSent: Boolean(s.notificationSent),
          })),
        };
        useStore.getState().setLocalState(serverState);
        useStore.getState().refreshFromStorage();
      }
    } catch (stateErr) {
      console.warn('[syncEngine] Full state refresh failed:', stateErr);
    }

    useStore.getState().setSyncStatus('idle');
    useStore.getState().setLastSyncAt(Date.now());
    return { success: true };

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[syncEngine] sync() error:', message);
    useStore.getState().setSyncStatus('error');
    return { success: false, error: message };
  }
}

// ─── Online / offline control ─────────────────────────────────────────────────

function setOnline(online: boolean): void {
  const store = useStore.getState();
  const wasOffline = !store.isOnline;

  if (wasOffline === !online) return;

  store.setIsOnline(online);
  if (!online) {
    store.setSyncStatus('offline');
  } else if (store.syncStatus === 'offline') {
    store.setSyncStatus('idle');
  }

  console.log(`[syncEngine] ${online ? 'online' : 'offline'}`);

  if (online && wasOffline) {
    sync().catch(console.error);
  }
}

// ─── Auto-sync ────────────────────────────────────────────────────────────────

function startAutoSync(intervalMs = 5000): () => void {
  sync().catch(console.error);

  const id = setInterval(() => {
    sync().catch(console.error);
  }, intervalMs);

  return () => clearInterval(id);
}

// ─── Singleton export ─────────────────────────────────────────────────────────

export const syncEngine = {
  sync,
  setOnline,
  startAutoSync,
  forceSync: sync,
};

export { applyOpLocally };
