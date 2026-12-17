import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio'
import { api } from '../api'
import { LOCAL_RECORDING_LIMITS, type LocalRecording } from '../domain/localRecordings'
import { localRecordingStore } from '../domain/localRecordings.native'
import { sttLanguage } from '../domain/session'
import { theme as T } from '../theme'

export function LocalRecordingLibrary({ ownerId, language }: { ownerId: string; language?: string }) {
  const [recordings, setRecordings] = useState<LocalRecording[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [transcription, setTranscription] = useState<{ id: string; text: string } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const player = useAudioPlayer(null, { preferredForwardBufferDuration: 1 })
  const playerState = useAudioPlayerStatus(player)

  const refresh = useCallback(async () => {
    if (!ownerId) return
    setLoading(true); setError(''); setNotice('')
    try { setRecordings(await localRecordingStore.list(ownerId)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load local recordings.') }
    finally { setLoading(false) }
  }, [ownerId])

  useEffect(() => {
    void refresh()
    return () => { try { player.pause() } catch {} }
  }, [player, refresh])

  useEffect(() => {
    if (playerState.didJustFinish) setPlayingId(null)
  }, [playerState.didJustFinish])

  const play = async (item: LocalRecording) => {
    try {
      if (playingId === item.id && playerState.playing) {
        player.pause(); setPlayingId(null); return
      }
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, allowsBackgroundRecording: false })
      player.replace(item.uri)
      player.play()
      setPlayingId(item.id)
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not play this local clip.') }
  }

  const transcribe = async (item: LocalRecording) => {
    if (busyId) return
    setBusyId(item.id); setError(''); setNotice(''); setTranscription(null)
    try {
      const result = await api.transcribe({ uri: item.uri, name: 'mockmate-recording.m4a', mimeType: 'audio/mp4' }, sttLanguage(language))
      if (result.fallback === 'typed-input') throw new Error('Voice transcription is unavailable. The local clip is unchanged; try again later or type instead.')
      if (!result.transcript) throw new Error('No speech was detected. The local clip is unchanged.')
      setTranscription({ id: item.id, text: result.transcript })
      setNotice('Transcription returned. The original audio remains on this device. Each transcription request uses your account’s voice allowance.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not transcribe this clip. It remains on this device.') }
    finally { setBusyId(null) }
  }

  const confirmDelete = (item: LocalRecording) => Alert.alert(
    'Delete local recording?',
    'This removes the clip from MockMate local storage on this device. It does not change your hosted session transcript; any OS-level backup copy is controlled by your device settings.',
    [
      { text: 'Keep recording', style: 'cancel' },
      { text: 'Delete recording', style: 'destructive', onPress: async () => {
        try {
          if (playingId === item.id) { player.pause(); setPlayingId(null) }
          await localRecordingStore.delete(ownerId, item.id)
          setRecordings(current => current.filter(recording => recording.id !== item.id))
          if (transcription?.id === item.id) setTranscription(null)
          setNotice('Local recording deleted from this device.')
          setError('')
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete this local recording.') }
      } },
    ],
  )

  const confirmDeleteAll = () => Alert.alert(
    'Delete all local recordings?',
    'This removes every recording for this account from MockMate local storage on this device. Hosted session text is not changed; any OS-level backup copy is controlled by your device settings.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete all recordings', style: 'destructive', onPress: async () => {
        try {
          player.pause(); setPlayingId(null)
          await localRecordingStore.deleteAll(ownerId)
          setRecordings([]); setTranscription(null)
          setNotice('All local recordings for this account were deleted from this device.')
          setError('')
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete all local recordings.') }
      } },
    ],
  )

  const totalBytes = recordings.reduce((sum, item) => sum + item.bytes, 0)
  return <View style={styles.card}>
    <View style={styles.header}>
      <View style={styles.headerText}><Text style={styles.title}>Local recordings</Text><Text style={styles.copy}>Audio stays in this app’s OS-sandboxed storage unless you tap Transcribe; MockMate does not add file-level encryption or account-cloud sync. Device backups may include app data depending on OS settings. It is account-scoped; signing out keeps it for the same account. Expired clips are cleaned up when this library opens or a new clip is saved. At most {LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount} clips / {formatBytes(LOCAL_RECORDING_LIMITS.maxStorageBytesPerAccount)} are retained; oldest clips may be removed at the limit.</Text></View>
      <Pressable accessibilityRole="button" onPress={() => void refresh()} disabled={loading} style={styles.refresh}><Text style={styles.actionText}>Refresh</Text></Pressable>
    </View>
    <Text style={styles.summary}>{recordings.length} / {LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount} clips · {formatBytes(totalBytes)} / {formatBytes(LOCAL_RECORDING_LIMITS.maxStorageBytesPerAccount)}</Text>
    {loading && <ActivityIndicator color={T.accent} />}
    {!loading && recordings.length === 0 && <Text style={styles.empty}>No local audio clips for this account. Recording begins only after you tap Record.</Text>}
    {recordings.map(item => <View key={item.id} style={styles.item}>
      <View style={styles.itemHeading}><Text style={styles.itemTitle}>{item.purpose === 'answer' ? 'Practice answer' : 'Interview question'}</Text><Text style={styles.itemMeta}>{item.durationSeconds}s · {formatBytes(item.bytes)}</Text></View>
      <Text style={styles.itemMeta}>{new Date(item.createdAt).toLocaleString()}</Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => void play(item)} style={styles.action}><Text style={styles.actionText}>{playingId === item.id && playerState.playing ? 'Pause' : 'Play'}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => void transcribe(item)} disabled={Boolean(busyId)} style={[styles.action, Boolean(busyId) && styles.disabled]}><Text style={styles.actionText}>{busyId === item.id ? 'Uploading…' : 'Transcribe · upload'}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => confirmDelete(item)} disabled={Boolean(busyId)} style={[styles.action, styles.deleteAction, Boolean(busyId) && styles.disabled]}><Text style={styles.deleteText}>Delete</Text></Pressable>
      </View>
      {transcription?.id === item.id && <View style={styles.transcript}><Text style={styles.transcriptLabel}>TRANSCRIPT · NOT SAVED TO HISTORY</Text><Text selectable style={styles.transcriptText}>{transcription.text}</Text></View>}
    </View>)}
    {recordings.length > 0 && <Pressable accessibilityRole="button" onPress={confirmDeleteAll} disabled={Boolean(busyId)} style={[styles.deleteAll, Boolean(busyId) && styles.disabled]}><Text style={styles.deleteText}>Delete all local recordings</Text></Pressable>}
    {!!notice && <Text style={styles.notice}>{notice}</Text>}
    {!!error && <Text style={styles.error}>{error}</Text>}
  </View>
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

const styles = StyleSheet.create({
  card: { backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: T.radius, padding: 17, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  headerText: { flex: 1, gap: 6 },
  title: { color: T.text, fontSize: 17, fontWeight: '800' },
  copy: { color: T.muted, fontSize: 13, lineHeight: 19 },
  refresh: { borderColor: T.accent, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  summary: { color: T.subtle, fontSize: 12, fontWeight: '700' },
  empty: { color: T.muted, lineHeight: 20, backgroundColor: T.elevated, padding: 12, borderRadius: 10 },
  item: { borderTopColor: T.border, borderTopWidth: 1, paddingTop: 12, gap: 8 },
  itemHeading: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  itemTitle: { color: T.text, fontWeight: '800', flex: 1 },
  itemMeta: { color: T.subtle, fontSize: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  action: { minHeight: 36, borderColor: T.accent, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  actionText: { color: T.accent, fontSize: 12, fontWeight: '800' },
  deleteAction: { borderColor: 'rgba(244,63,94,0.45)' },
  deleteText: { color: T.danger, fontSize: 12, fontWeight: '800' },
  deleteAll: { minHeight: 42, borderColor: 'rgba(244,63,94,0.45)', borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  transcript: { gap: 6, backgroundColor: 'rgba(20,184,166,0.07)', padding: 12, borderRadius: 9 },
  transcriptLabel: { color: T.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  transcriptText: { color: T.text, lineHeight: 20 },
  notice: { color: T.accent, lineHeight: 19 },
  error: { color: T.danger, lineHeight: 19 },
})
