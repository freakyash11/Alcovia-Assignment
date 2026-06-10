import { create } from 'zustand';
import { getLocalState, saveLocalState } from '../storage/localDB';
import { syncEngine } from '../sync/syncEngine';
import type { StudentState } from '../types';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

interface StoreState {
  localState: StudentState;
  setLocalState: (updater: StudentState | ((prev: StudentState) => StudentState)) => void;
  isOnline: boolean;
  setIsOnline: (online: boolean) => void;
  syncStatus: SyncStatus;
  setSyncStatus: (status: SyncStatus) => void;
  lastSyncAt: number | null;
  setLastSyncAt: (ts: number | null) => void;
  pendingOpsCount: number;
  setPendingOpsCount: (count: number) => void;
  refreshFromStorage: () => void;
}

export const useStore = create<StoreState>((set, get) => ({
  localState: getLocalState(),
  setLocalState: (updater) => {
    set((state) => {
      const nextState = typeof updater === 'function' ? updater(state.localState) : updater;
      saveLocalState(nextState);
      return { localState: nextState };
    });
  },
  isOnline: true,
  setIsOnline: (online) => {
    if (get().isOnline === online) return;
    set({ isOnline: online });
    syncEngine.setOnline(online);
  },
  syncStatus: 'idle',
  setSyncStatus: (status) => set({ syncStatus: status }),
  lastSyncAt: null,
  setLastSyncAt: (ts) => set({ lastSyncAt: ts }),
  pendingOpsCount: 0,
  setPendingOpsCount: (count) => set({ pendingOpsCount: count }),
  refreshFromStorage: () => set({ localState: getLocalState() }),
}));
