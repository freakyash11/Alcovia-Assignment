import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useStore } from '../store/useStore';
import { enqueueOp } from '../storage/opQueue';
import { getClientId } from '../storage/localDB';
import { v4 as uuidv4 } from 'uuid';

type ViewState = 'idle' | 'running' | 'success' | 'fail';

export function FocusScreen() {
  const { localState, setLocalState, isOnline, syncStatus } = useStore();
  const [selectedDuration, setSelectedDuration] = useState<number>(25);

  const [viewState, setViewState] = useState<ViewState>('idle');
  const [failReason, setFailReason] = useState<string>('');

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [targetMinutes, setTargetMinutes] = useState<number>(25);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stateRef = useRef({ sessionId, targetMinutes });
  useEffect(() => {
    stateRef.current = { sessionId, targetMinutes };
  }, [sessionId, targetMinutes]);

  const clientId = getClientId();
  const ACTIVE_SESSION_KEY = `alcovia_${clientId}_active_session`;

  // Restore active session on mount
  useEffect(() => {
    const activeId = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (activeId) {
      const session = localState.recentSessions.find(s => s.id === activeId);
      if (session && session.status === 'running') {
        const elapsed = Math.floor((Date.now() - session.startedAt) / 1000);
        const remaining = session.targetMinutes * 60 - elapsed;
        if (remaining > 0) {
          setSessionId(activeId);
          setTargetMinutes(session.targetMinutes);
          setRemainingSeconds(remaining);
          setViewState('running');
        } else {
          // Time expired while away, just fail it for simplicity
          localStorage.removeItem(ACTIVE_SESSION_KEY);
        }
      } else {
        localStorage.removeItem(ACTIVE_SESSION_KEY);
      }
    }
  }, []);

  // Countdown timer
  useEffect(() => {
    if (viewState === 'running') {
      timerRef.current = setInterval(() => {
        setRemainingSeconds((prev) => {
          if (prev <= 1) {
            if (timerRef.current) clearInterval(timerRef.current);
            onSessionSuccess();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [viewState]);

  // App visibility / backgrounding detection
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (viewState !== 'running') return;
      if (document.hidden) {
        graceTimerRef.current = setTimeout(() => {
          onSessionFail('app_switch');
        }, 5000);
      } else {
        if (graceTimerRef.current) {
          clearTimeout(graceTimerRef.current);
          graceTimerRef.current = null;
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [viewState]);

  // Actions
  function todayUTC() { return new Date().toISOString().slice(0, 10); }
  function yesterdayUTC() {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  const onStartSession = () => {
    const newSessionId = uuidv4();
    const now = Date.now();
    
    enqueueOp({
      type: 'SESSION_START',
      payload: { sessionId: newSessionId, targetMinutes: selectedDuration, startedAt: now, clientId }
    });

    setLocalState((prev) => {
      const newSession = {
        id: newSessionId,
        clientId,
        targetMinutes: selectedDuration,
        startedAt: now,
        endedAt: null,
        status: 'running' as const,
        failReason: null,
        rewardGranted: false,
        notificationSent: false,
      };
      return {
        ...prev,
        recentSessions: [newSession, ...prev.recentSessions].slice(0, 20)
      };
    });

    localStorage.setItem(ACTIVE_SESSION_KEY, newSessionId);
    
    setSessionId(newSessionId);
    setTargetMinutes(selectedDuration);
    setRemainingSeconds(selectedDuration * 60);
    setViewState('running');
  };

  const onSessionSuccess = () => {
    const currentSessionId = stateRef.current.sessionId;
    const currentTargetMinutes = stateRef.current.targetMinutes;
    if (!currentSessionId) return;
    
    if (timerRef.current) clearInterval(timerRef.current);
    if (graceTimerRef.current) clearTimeout(graceTimerRef.current);

    enqueueOp({
      type: 'SESSION_SUCCESS',
      payload: { sessionId: currentSessionId, endedAt: Date.now(), durationMinutes: currentTargetMinutes }
    });

    setLocalState((prev) => {
      const today = todayUTC();
      const yesterday = yesterdayUTC();
      let newStreak = prev.streak;
      if (prev.lastFocusDate === yesterday) {
        newStreak += 1;
      } else if (prev.lastFocusDate !== today) {
        newStreak = 1;
      }

      return {
        ...prev,
        coins: prev.coins + 50,
        todayFocusMinutes: prev.todayFocusMinutes + currentTargetMinutes,
        streak: newStreak,
        lastFocusDate: today,
        recentSessions: prev.recentSessions.map(s => 
          s.id === currentSessionId ? { ...s, status: 'success', endedAt: Date.now() } : s
        )
      };
    });

    localStorage.removeItem(ACTIVE_SESSION_KEY);
    setViewState('success');
  };

  const onSessionFail = (reason: 'give_up' | 'app_switch') => {
    const currentSessionId = stateRef.current.sessionId;
    if (!currentSessionId) return;
    
    if (timerRef.current) clearInterval(timerRef.current);
    if (graceTimerRef.current) clearTimeout(graceTimerRef.current);

    enqueueOp({
      type: 'SESSION_FAIL',
      payload: { sessionId: currentSessionId, endedAt: Date.now(), failReason: reason }
    });

    setLocalState((prev) => ({
      ...prev,
      recentSessions: prev.recentSessions.map(s => 
        s.id === currentSessionId ? { ...s, status: 'fail', endedAt: Date.now(), failReason: reason } : s
      )
    }));

    localStorage.removeItem(ACTIVE_SESSION_KEY);
    setFailReason(reason);
    setViewState('fail');
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.onlineStatus}>
          {isOnline ? '● online' : '● offline'} {syncStatus === 'syncing' ? '(syncing)' : ''}
        </Text>
      </View>

      {viewState === 'idle' && (
        <View style={styles.card}>
          <Text style={styles.title}>🎯 Focus Session</Text>
          <View style={styles.stats}>
            <Text style={styles.statText}>Coins: {localState.coins}</Text>
            <Text style={styles.statText}>Streak: {localState.streak} days</Text>
            <Text style={styles.statText}>Today: {localState.todayFocusMinutes} min</Text>
          </View>

          <Text style={styles.subtitle}>Select Duration</Text>
          <View style={styles.durationRow}>
            {[25, 45, 60].map((min) => (
              <TouchableOpacity 
                key={min} 
                style={[styles.durationBtn, selectedDuration === min && styles.durationBtnActive]}
                onPress={() => setSelectedDuration(min)}
              >
                <Text style={[styles.durationText, selectedDuration === min && styles.durationTextActive]}>
                  {selectedDuration === min ? '●' : '○'} {min} min
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <TouchableOpacity style={styles.startBtn} onPress={onStartSession}>
            <Text style={styles.startBtnText}>START SESSION</Text>
          </TouchableOpacity>
        </View>
      )}

      {viewState === 'running' && (
        <View style={styles.card}>
          <Text style={styles.timerText}>⏱ {formatTime(remainingSeconds)} remaining</Text>
          <View style={styles.progressBarBg}>
            <View style={[styles.progressBarFill, { width: `${Math.max(0, (1 - remainingSeconds / (targetMinutes * 60))) * 100}%` }]} />
          </View>
          <TouchableOpacity style={styles.giveUpBtn} onPress={() => onSessionFail('give_up')}>
            <Text style={styles.giveUpBtnText}>Give Up</Text>
          </TouchableOpacity>
        </View>
      )}

      {viewState === 'success' && (
        <View style={styles.card}>
          <Text style={styles.title}>✅ Session Complete!</Text>
          <Text style={styles.successText}>+50 coins earned</Text>
          <Text style={styles.successText}>Streak: {localState.streak} days</Text>
          <TouchableOpacity style={[styles.startBtn, { marginTop: 16 }]} onPress={() => setViewState('idle')}>
            <Text style={styles.startBtnText}>Start Another</Text>
          </TouchableOpacity>
        </View>
      )}

      {viewState === 'fail' && (
        <View style={styles.card}>
          <Text style={styles.title}>❌ Session Failed</Text>
          <Text style={styles.failText}>
            Reason: {failReason === 'app_switch' ? 'Switched away from app' : 'Gave up'}
          </Text>
          <TouchableOpacity style={styles.startBtn} onPress={() => setViewState('idle')}>
            <Text style={styles.startBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: '#0f0f1a', alignItems: 'center', justifyContent: 'center' },
  header: { position: 'absolute', top: 20, left: 20 },
  onlineStatus: { color: '#7c8ba1', fontSize: 12 },
  card: { backgroundColor: '#1a1a2e', padding: 24, borderRadius: 16, width: '100%', maxWidth: 400, borderWidth: 1, borderColor: '#2d2d4e' },
  title: { fontSize: 24, fontWeight: 'bold', color: '#e2e8f0', marginBottom: 16, textAlign: 'center' },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 24, backgroundColor: '#0a0a14', padding: 12, borderRadius: 8 },
  statText: { color: '#a0aec0', fontSize: 12, fontWeight: '600' },
  subtitle: { fontSize: 16, color: '#c4c9d4', marginBottom: 12, textAlign: 'center' },
  durationRow: { flexDirection: 'row', justifyContent: 'center', gap: 12, marginBottom: 24 },
  durationBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20, backgroundColor: '#2d2d4e' },
  durationBtnActive: { backgroundColor: '#4f46e5' },
  durationText: { color: '#a0aec0', fontSize: 14 },
  durationTextActive: { color: '#ffffff', fontWeight: 'bold' },
  startBtn: { backgroundColor: '#22c55e', padding: 16, borderRadius: 12, alignItems: 'center' },
  startBtnText: { color: '#ffffff', fontSize: 16, fontWeight: 'bold' },
  timerText: { fontSize: 40, color: '#e2e8f0', fontWeight: 'bold', textAlign: 'center', marginBottom: 24, fontVariant: ['tabular-nums'] },
  progressBarBg: { height: 8, backgroundColor: '#2d2d4e', borderRadius: 4, overflow: 'hidden', marginBottom: 32 },
  progressBarFill: { height: '100%', backgroundColor: '#6366f1' },
  giveUpBtn: { backgroundColor: '#ef4444', padding: 16, borderRadius: 12, alignItems: 'center' },
  giveUpBtnText: { color: '#ffffff', fontSize: 16, fontWeight: 'bold' },
  successText: { fontSize: 18, color: '#a0aec0', textAlign: 'center', marginBottom: 8 },
  failText: { fontSize: 16, color: '#ef4444', textAlign: 'center', marginBottom: 24 },
});
