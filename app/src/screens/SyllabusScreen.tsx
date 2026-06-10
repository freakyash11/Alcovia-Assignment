import React from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useStore } from '../store/useStore';
import { enqueueOp } from '../storage/opQueue';
import { getClientId } from '../storage/localDB';
import type { Task, TaskStatus } from '../types';

function ProgressBar({ percent }: { percent: number }) {
  return (
    <View style={styles.progressBarBg}>
      <View style={[styles.progressBarFill, { width: `${Math.max(0, Math.min(100, percent))}%` }]} />
    </View>
  );
}

export function SyllabusScreen() {
  const { localState, setLocalState, isOnline, syncStatus } = useStore();
  
  // Group tasks by subject -> chapter (excluding deleted)
  const groupedTasks = localState.tasks
    .filter(t => !t.deleted)
    .reduce((acc, task) => {
      if (!acc[task.subjectId]) acc[task.subjectId] = {};
      if (!acc[task.subjectId][task.chapterId]) acc[task.subjectId][task.chapterId] = [];
      acc[task.subjectId][task.chapterId].push(task);
      return acc;
    }, {} as Record<string, Record<string, Task[]>>);

  const handleSelectTask = (taskId: string, currentStatus: TaskStatus) => {
    let nextStatus: TaskStatus = 'not_started';
    if (currentStatus === 'not_started') nextStatus = 'in_progress';
    else if (currentStatus === 'in_progress') nextStatus = 'done';
    
    const clientId = getClientId();

    const op = enqueueOp({
      type: 'TASK_UPDATE',
      payload: {
        taskId,
        status: nextStatus,
        clientId,
      },
    });

    op.payload.lamport = op.lamport;

    setLocalState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? { ...t, status: nextStatus, lamport: op.lamport, updatedBy: clientId }
          : t
      )
    }));
  };

  const handleTaskDelete = (taskId: string) => {
    const clientId = getClientId();

    const op = enqueueOp({
      type: 'TASK_DELETE',
      payload: {
        taskId,
        clientId,
      },
    });

    op.payload.lamport = op.lamport;

    setLocalState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? { ...t, deleted: true, lamport: op.lamport, updatedBy: clientId }
          : t
      )
    }));
  };

  const calculateChapterProgress = (tasks: Task[]) => {
    if (tasks.length === 0) return 0;
    const doneCount = tasks.filter(t => t.status === 'done').length;
    return Math.round((doneCount / tasks.length) * 100);
  };

  const calculateSubjectProgress = (chapters: Record<string, Task[]>) => {
    const chapterKeys = Object.keys(chapters);
    if (chapterKeys.length === 0) return 0;
    let totalPct = 0;
    for (const key of chapterKeys) {
      totalPct += calculateChapterProgress(chapters[key]);
    }
    return Math.round(totalPct / chapterKeys.length);
  };

  const getStatusIcon = (status: TaskStatus) => {
    if (status === 'done') return '☑';
    if (status === 'in_progress') return '◐';
    return '○';
  };

  const getStatusText = (status: TaskStatus) => {
    if (status === 'done') return 'Done';
    if (status === 'in_progress') return 'In Progress';
    return 'Not started';
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.onlineStatus}>
          {isOnline ? '● online' : '● offline'} {syncStatus === 'syncing' ? '(syncing)' : ''}
        </Text>
      </View>

      <ScrollView style={styles.scrollContainer} contentContainerStyle={styles.content}>
        <Text style={styles.heading}>📚 Syllabus</Text>

        {Object.keys(groupedTasks).map(subjectId => {
          const chapters = groupedTasks[subjectId];
          const subjectPct = calculateSubjectProgress(chapters);

          return (
            <View key={subjectId} style={styles.subjectContainer}>
              {/* Subject Header */}
              <View style={styles.rowHeader}>
                <Text style={styles.subjectTitle}>{subjectId.replace('subj_', '').toUpperCase()}</Text>
                <View style={styles.progressContainer}>
                  <ProgressBar percent={subjectPct} />
                  <Text style={styles.pctText}>{subjectPct}%</Text>
                </View>
              </View>

              {/* Chapters */}
              {Object.keys(chapters).map((chapterId, idx) => {
                const chapterTasks = chapters[chapterId];
                const chapterPct = calculateChapterProgress(chapterTasks);
                const isLastChapter = idx === Object.keys(chapters).length - 1;

                return (
                  <View key={chapterId} style={styles.chapterContainer}>
                    {/* Chapter Header */}
                    <View style={styles.rowHeader}>
                      <View style={styles.chapterTitleRow}>
                        <Text style={styles.treeLine}>{isLastChapter ? '└' : '├'}</Text>
                        <Text style={styles.chapterTitle}>{chapterId.split('_').pop()?.toUpperCase()}</Text>
                      </View>
                      <View style={styles.progressContainer}>
                        <ProgressBar percent={chapterPct} />
                        <Text style={styles.pctText}>{chapterPct}%</Text>
                      </View>
                    </View>

                    {/* Tasks */}
                    <View style={styles.tasksContainer}>
                      {chapterTasks.map(task => (
                        <View key={task.id} style={styles.taskRow}>
                          <View style={styles.taskTreeLineContainer}>
                            <Text style={styles.treeLine}>{!isLastChapter ? '│' : ' '}</Text>
                          </View>
                          <TouchableOpacity 
                            style={styles.taskContent}
                            onPress={() => handleSelectTask(task.id, task.status)}
                          >
                            <Text style={[
                              styles.taskIcon, 
                              task.status === 'done' && styles.taskIconDone,
                              task.status === 'in_progress' && styles.taskIconInProgress
                            ]}>
                              {getStatusIcon(task.status)}
                            </Text>
                            <Text style={[
                              styles.taskTitle,
                              task.status === 'done' && styles.taskTitleDone
                            ]} numberOfLines={1}>
                              {task.title.split('—').pop()?.trim() || task.title}
                            </Text>
                            <Text style={styles.taskStatusText}>{getStatusText(task.status)}</Text>
                          </TouchableOpacity>
                          <TouchableOpacity 
                            style={styles.deleteBtn}
                            onPress={() => handleTaskDelete(task.id)}
                          >
                            <Text style={styles.deleteBtnText}>🗑</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f1a' },
  header: { position: 'absolute', top: 20, left: 20, zIndex: 10 },
  onlineStatus: { color: '#7c8ba1', fontSize: 12 },
  scrollContainer: { flex: 1, marginTop: 40 },
  content: { padding: 20, paddingBottom: 40 },
  heading: { fontSize: 26, fontWeight: '700', color: '#e2e8f0', marginBottom: 24 },
  
  subjectContainer: { marginBottom: 32 },
  rowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  subjectTitle: { fontSize: 18, fontWeight: '700', color: '#e2e8f0', letterSpacing: 1 },
  
  progressContainer: { flexDirection: 'row', alignItems: 'center', width: 100, justifyContent: 'flex-end' },
  progressBarBg: { width: 60, height: 8, backgroundColor: '#2d2d4e', borderRadius: 4, overflow: 'hidden', marginRight: 8 },
  progressBarFill: { height: '100%', backgroundColor: '#6366f1' },
  pctText: { fontSize: 12, color: '#a0aec0', width: 28, textAlign: 'right', fontVariant: ['tabular-nums'] },
  
  chapterContainer: { marginTop: 8 },
  chapterTitleRow: { flexDirection: 'row', alignItems: 'center' },
  treeLine: { color: '#4a5568', fontSize: 16, marginRight: 8, width: 12, textAlign: 'center' },
  chapterTitle: { fontSize: 14, fontWeight: '600', color: '#c4c9d4' },
  
  tasksContainer: { marginTop: 4 },
  taskRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  taskTreeLineContainer: { width: 20, alignItems: 'center' },
  
  taskContent: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  taskIcon: { fontSize: 16, color: '#7c8ba1', marginRight: 8, width: 20, textAlign: 'center' },
  taskIconDone: { color: '#22c55e' },
  taskIconInProgress: { color: '#f59e0b' },
  taskTitle: { flex: 1, fontSize: 14, color: '#a0aec0' },
  taskTitleDone: { color: '#4a5568', textDecorationLine: 'line-through' },
  taskStatusText: { fontSize: 12, color: '#7c8ba1', width: 80, textAlign: 'right' },
  
  deleteBtn: { padding: 4, paddingHorizontal: 8 },
  deleteBtnText: { fontSize: 14, color: '#ef4444' },
});
