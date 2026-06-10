import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
} from 'react-native';
import { enqueueOp, getAllOps, getPendingOps } from '../storage/opQueue';
import { getClientId, getLastServerSeq } from '../storage/localDB';
import { syncEngine } from '../sync/syncEngine';
import { useStore } from '../store/useStore';
import { v4 as uuidv4 } from 'uuid';

function todayUTC() { return new Date().toISOString().slice(0, 10); }
function yesterdayUTC() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function DevPanel() {
  const clientId = getClientId();
  const { localState, setLocalState, isOnline, setIsOnline, syncStatus, lastSyncAt } = useStore();
  const [now, setNow] = useState(Date.now());
  const [ops, setOps] = useState(getAllOps());
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
      setOps(getAllOps());
      setPendingCount(getPendingOps().filter(o => !o.synced).length);
    }, 2000);
    return () => clearInterval(id);
  }, []);

  const handleChangeDevice = () => {
    const newId = prompt('Enter new Client ID (e.g., device_B):', clientId);
    if (newId && newId !== clientId) {
      window.location.href = `/?clientId=${encodeURIComponent(newId)}`;
    }
  };

  const handleToggleOnline = () => {
    setIsOnline(!isOnline);
  };

  const handleForceSync = () => {
    syncEngine.forceSync();
  };

  const lastSyncStr = lastSyncAt ? `${Math.floor((now - lastSyncAt) / 1000)}s ago` : 'Never';

  // Scenarios
  const handleScenarioSuccessOffline = () => {
    useStore.getState().setIsOnline(false);
    const sessionId = uuidv4();
    const targetMinutes = 1;
    const startedAt = Date.now() - 60000;

    enqueueOp({
      type: 'SESSION_START',
      payload: { sessionId, targetMinutes, startedAt, clientId }
    });
    enqueueOp({
      type: 'SESSION_SUCCESS',
      payload: { sessionId, endedAt: Date.now(), durationMinutes: targetMinutes }
    });

    const prev = useStore.getState().localState;
    const safeCoins = Number(prev.coins) || 0;
    const safeStreak = Number(prev.streak) || 0;
    const safeFocus = Number(prev.todayFocusMinutes) || 0;

    let newStreak = safeStreak;
    const today = todayUTC();
    const yesterday = yesterdayUTC();
    if (prev.lastFocusDate === yesterday) newStreak += 1;
    else if (prev.lastFocusDate !== today) newStreak = 1;

    const updatedState = {
      ...prev,
      coins: safeCoins + 50,
      todayFocusMinutes: safeFocus + targetMinutes,
      streak: newStreak,
      lastFocusDate: today,
      recentSessions: [
        {
          id: sessionId, clientId, targetMinutes, startedAt, endedAt: Date.now(),
          status: 'success' as const, failReason: null, rewardGranted: false, notificationSent: false
        },
        ...prev.recentSessions
      ].slice(0, 20)
    };

    useStore.getState().setLocalState(updatedState);

    setTimeout(() => {
      alert("Session completed offline. Coins +50. Reconnect to sync.");
    }, 10);
  };

  const handleScenarioFailOffline = () => {
    setIsOnline(false);
    const sessionId = uuidv4();
    const targetMinutes = 1;
    const startedAt = Date.now() - 10000;

    enqueueOp({
      type: 'SESSION_START',
      payload: { sessionId, targetMinutes, startedAt, clientId }
    });
    enqueueOp({
      type: 'SESSION_FAIL',
      payload: { sessionId, endedAt: Date.now(), failReason: 'give_up' }
    });

    useStore.getState().setLocalState(prev => ({
      ...prev,
      recentSessions: [
        {
          id: sessionId, clientId, targetMinutes, startedAt, endedAt: Date.now(),
          status: 'fail' as const, failReason: 'give_up', rewardGranted: false, notificationSent: false
        },
        ...prev.recentSessions
      ].slice(0, 20)
    }));

    setTimeout(() => {
      alert("Session failed offline (give_up).");
    }, 10);
  };

  const handleScenarioMarkTaskOffline = () => {
    setIsOnline(false);
    const task = localState.tasks.find(t => !t.deleted && t.status !== 'done');
    if (!task) {
      alert("No non-done tasks available.");
      return;
    }

    const op = enqueueOp({
      type: 'TASK_UPDATE',
      payload: { taskId: task.id, status: 'done', clientId }
    });
    op.payload.lamport = op.lamport;

    useStore.getState().setLocalState(prev => ({
      ...prev,
      tasks: prev.tasks.map(t => t.id === task.id ? { ...t, status: 'done', lamport: op.lamport, updatedBy: clientId } : t)
    }));

    setTimeout(() => {
      alert(`Task '${task.title}' marked done offline.`);
    }, 10);
  };

  const handleScenarioDeleteTask = () => {
    const task = localState.tasks.find(t => !t.deleted);
    if (!task) {
      alert("No tasks left to delete.");
      return;
    }

    const op = enqueueOp({
      type: 'TASK_DELETE',
      payload: { taskId: task.id, clientId }
    });
    op.payload.lamport = op.lamport;

    useStore.getState().setLocalState(prev => ({
      ...prev,
      tasks: prev.tasks.map(t => t.id === task.id ? { ...t, deleted: true, lamport: op.lamport, updatedBy: clientId } : t)
    }));

    setTimeout(() => {
      alert(`Task '${task.title}' deleted.`);
    }, 10);
  };

  const handleTestN8n = async () => {
    const session = localState.recentSessions.find(s => s.status === 'success');
    if (!session) {
      alert("No successful sessions found to trigger n8n.");
      return;
    }

    try {
      const res = await fetch(`http://localhost:3001/api/sync/notify-test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Server error');
      alert(`n8n Triggered! \nStatus: ${data.message || 'Success'}`);
    } catch (err: any) {
      alert(`n8n Test Failed: ${err.message}`);
    }
  };

  const last10Ops = [...ops].reverse().slice(0, 10);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>🔧 Dev Panel</Text>

      <View style={styles.headerRow}>
        <Text style={styles.deviceText}>Device ID: {clientId}</Text>
        <TouchableOpacity style={styles.changeBtn} onPress={handleChangeDevice}>
          <Text style={styles.changeBtnText}>[Change]</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>NETWORK</Text>
        <Text style={styles.statLine}>
          Status: <Text style={{ color: isOnline ? '#22c55e' : '#ef4444' }}>{isOnline ? '🟢 ONLINE' : '🔴 OFFLINE'}</Text>
        </Text>
        <View style={styles.actionsRow}>
          <TouchableOpacity style={styles.btn} onPress={handleToggleOnline}>
            <Text style={styles.btnText}>{isOnline ? 'Go Offline' : 'Go Online'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.btnSync} onPress={handleForceSync} disabled={!isOnline || syncStatus === 'syncing'}>
            <Text style={styles.btnText}>{syncStatus === 'syncing' ? 'Syncing...' : 'Force Sync Now'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>SYNC STATUS</Text>
        <Text style={styles.statLine}>Last sync: <Text style={styles.statValue}>{lastSyncStr}</Text></Text>
        <Text style={styles.statLine}>Pending ops: <Text style={styles.statValue}>{pendingCount}</Text></Text>
        <Text style={styles.statLine}>Last server seq: <Text style={styles.statValue}>{getLastServerSeq()}</Text></Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>STUDENT STATE</Text>
        <Text style={styles.statLine}>Coins: <Text style={styles.statValue}>{localState.coins}</Text></Text>
        <Text style={styles.statLine}>Streak: <Text style={styles.statValue}>{localState.streak} days</Text></Text>
        <Text style={styles.statLine}>Today's focus: <Text style={styles.statValue}>{localState.todayFocusMinutes} min</Text></Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>SCENARIOS</Text>
        <TouchableOpacity style={styles.scenarioBtn} onPress={handleScenarioSuccessOffline}>
          <Text style={styles.scenarioBtnText}>Complete Focus Session (offline)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.scenarioBtn} onPress={handleScenarioFailOffline}>
          <Text style={styles.scenarioBtnText}>Fail Focus Session (give_up)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.scenarioBtn} onPress={handleScenarioMarkTaskOffline}>
          <Text style={styles.scenarioBtnText}>Mark random task Done (offline)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.scenarioBtn} onPress={handleScenarioDeleteTask}>
          <Text style={styles.scenarioBtnText}>Delete random task</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.scenarioBtn} onPress={handleTestN8n}>
          <Text style={styles.scenarioBtnText}>Test n8n Notification</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>OP QUEUE (last 10)</Text>
        {last10Ops.length === 0 ? (
          <Text style={styles.emptyText}>Queue is empty</Text>
        ) : (
          last10Ops.map(op => (
            <View key={op.id} style={styles.opRow}>
              <Text style={styles.opType}>[{op.type}]</Text>
              <Text style={styles.opId}>{op.id.slice(0, 8)}</Text>
              <Text style={op.synced ? styles.opSynced : styles.opPend}>
                {op.synced ? '✓ synced' : '⏳ pend'}
              </Text>
            </View>
          ))
        )}
      </View>

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f1a' },
  content: { padding: 20, paddingBottom: 40 },
  heading: { fontSize: 26, fontWeight: '700', color: '#e2e8f0', marginBottom: 16 },
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 24, justifyContent: 'space-between' },
  deviceText: { fontSize: 16, color: '#e2e8f0', fontWeight: 'bold' },
  changeBtn: { padding: 8 },
  changeBtnText: { color: '#6366f1', fontSize: 14, fontWeight: 'bold' },
  card: {
    backgroundColor: '#1a1a2e',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2d2d4e',
  },
  cardTitle: { fontSize: 13, color: '#7c8ba1', fontWeight: 'bold', letterSpacing: 1, marginBottom: 12 },
  statLine: { fontSize: 15, color: '#a0aec0', marginBottom: 8 },
  statValue: { color: '#e2e8f0', fontWeight: '600' },
  actionsRow: { flexDirection: 'row', marginTop: 12, gap: 12 },
  btn: { backgroundColor: '#374151', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, flex: 1, alignItems: 'center' },
  btnSync: { backgroundColor: '#4f46e5', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, flex: 1, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  scenarioBtn: {
    backgroundColor: '#2d2d4e',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    marginBottom: 8,
  },
  scenarioBtnText: { color: '#c4c9d4', fontSize: 14, fontWeight: '500' },
  opRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  opType: { color: '#a0aec0', width: 130, fontSize: 13, fontFamily: 'monospace' },
  opId: { color: '#7c8ba1', flex: 1, fontSize: 13, fontFamily: 'monospace' },
  opSynced: { color: '#22c55e', fontSize: 13, fontWeight: '600' },
  opPend: { color: '#f59e0b', fontSize: 13, fontWeight: '600' },
  emptyText: { color: '#7c8ba1', fontSize: 14, fontStyle: 'italic' },
});
