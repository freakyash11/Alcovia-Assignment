import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  SafeAreaView,
  StatusBar,
} from 'react-native';
import { FocusScreen }    from './screens/FocusScreen';
import { SyllabusScreen } from './screens/SyllabusScreen';
import { DevPanel }       from './screens/DevPanel';
import { syncEngine }     from './sync/syncEngine';
import { useStore }       from './store/useStore';

type Tab = 'focus' | 'syllabus' | 'dev';

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'focus',    label: 'Focus',    icon: '🎯' },
  { key: 'syllabus', label: 'Syllabus', icon: '📚' },
  { key: 'dev',      label: 'Dev',      icon: '🛠' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('focus');

  const { localState, syncStatus } = useStore();
  const { coins, streak } = localState;

  // ── Mount: start auto-sync and online/offline listeners ───────────────────
  useEffect(() => {
    const stopAutoSync = syncEngine.startAutoSync(5000);

    const handleOnline  = () => syncEngine.setOnline(true);
    const handleOffline = () => syncEngine.setOnline(false);
    window.addEventListener('online',  handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      stopAutoSync();
      window.removeEventListener('online',  handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // ── Sync indicator colour ──────────────────────────────────────────────────
  const syncDotColor =
    syncStatus === 'syncing' ? '#6366f1' :
    syncStatus === 'offline' ? '#f59e0b' :
    syncStatus === 'error'   ? '#ef4444' : '#22c55e';

  const renderScreen = () => {
    switch (activeTab) {
      case 'focus':    return <FocusScreen />;
      case 'syllabus': return <SyllabusScreen />;
      case 'dev':      return <DevPanel />;
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#0f0f1a" />

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <View style={styles.header}>
        <Text style={styles.logo}>alcovia</Text>
        <View style={styles.headerRight}>
          <Text style={styles.stats}>🔥 {streak}d · 🪙 {coins}</Text>
          {/* Sync status dot */}
          <View style={[styles.syncDot, { backgroundColor: syncDotColor }]} />
        </View>
      </View>

      {/* ── Screen ─────────────────────────────────────────────────────────── */}
      <View style={styles.screen}>{renderScreen()}</View>

      {/* ── Tab Bar ────────────────────────────────────────────────────────── */}
      <View style={styles.tabBar}>
        {TABS.map((tab) => (
          <TouchableOpacity
            key={tab.key}
            style={styles.tab}
            onPress={() => setActiveTab(tab.key)}
          >
            <Text style={styles.tabIcon}>{tab.icon}</Text>
            <Text style={[styles.tabLabel, activeTab === tab.key && styles.tabLabelActive]}>
              {tab.label}
            </Text>
            {activeTab === tab.key && <View style={styles.tabIndicator} />}
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0f0f1a' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e1e35',
  },
  logo:        { fontSize: 18, fontWeight: '800', color: '#6366f1', letterSpacing: 1.5 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stats:       { fontSize: 12, color: '#a0aec0', fontWeight: '600' },
  syncDot:     { width: 8, height: 8, borderRadius: 4 },
  screen:      { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: '#1e1e35',
    backgroundColor: '#0f0f1a',
  },
  tab:           { flex: 1, alignItems: 'center', paddingVertical: 10, position: 'relative' },
  tabIcon:       { fontSize: 20, marginBottom: 2 },
  tabLabel:      { fontSize: 11, color: '#4a5568', fontWeight: '600' },
  tabLabelActive:{ color: '#6366f1' },
  tabIndicator:  {
    position: 'absolute',
    top: 0,
    width: 32,
    height: 2,
    backgroundColor: '#6366f1',
    borderRadius: 1,
  },
});
