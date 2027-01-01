import { StatusBar } from 'expo-status-bar'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { ApiError, api, apiConfigured, setUnauthorizedHandler, type Account, type LiveCompanionSnapshot, type SyncedSession } from './src/api'
import { stopAndClearCompanion, type CompanionCleanupResult } from './src/domain/companionSession'
import { scoreProgress } from '../shared/scoreProgress.js'
import { DocumentSetup } from './src/components/DocumentSetup'
import { InterviewSession } from './src/components/InterviewSession'
import { LocalRecordingLibrary } from './src/components/LocalRecordingLibrary'
import { localRecordingStore } from './src/domain/localRecordingAdapter'
import {
  PLAYBOOK_LIMIT,
  RESPONSE_STYLES,
  SESSION_MODES,
  STARTER_PLAYBOOK,
  isValidCompanionCode,
  normalizeCompanionCode,
  sessionTitle,
  validateSessionDraft,
  type ResponseStyle,
  type SessionDraft,
  type SessionMode,
} from './src/domain/session'
import { theme as T } from './src/theme'

type Tab = 'prepare' | 'history' | 'companion' | 'account'
type Mode = SessionMode

const tabs: { key: Tab; icon: string; label: string }[] = [
  { key: 'prepare', icon: '⌂', label: 'Prepare' },
  { key: 'history', icon: '◷', label: 'History' },
  { key: 'companion', icon: '◎', label: 'Companion' },
  { key: 'account', icon: '○', label: 'Account' },
]

function showLogoutCleanupWarning(cleanup: CompanionCleanupResult) {
  const warnings = [
    !cleanup.relayStopped && 'MockMate could not confirm relay deletion. If a desktop session is still sharing, end Live there; any unreachable relay expires within two hours.',
    !cleanup.companionIdCleared && 'This device could not clear its saved phone-companion ID.',
    cleanup.ownerIdCleared === false && 'This device could not clear its saved account recovery key. Clear MockMate app storage through device settings before another account uses this installation.',
  ].filter(Boolean)
  if (warnings.length) Alert.alert('Signed out; cleanup incomplete', warnings.join(' '))
}

export default function App() {
  const [booting, setBooting] = useState(true)
  const [authenticated, setAuthenticated] = useState(false)
  const [bootError, setBootError] = useState('')
  const [account, setAccount] = useState<Account | null>(null)

  const loadAccount = useCallback(async () => {
    setBootError('')
    if (!await api.hasToken()) return setAuthenticated(false)
    try {
      const next = await api.account()
      setAccount(next)
      setAuthenticated(true)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setAccount(null)
        setAuthenticated(false)
        return
      }
      if (await api.hasToken()) {
        setBootError(error instanceof Error ? error.message : 'Could not reach MockMate. Check your connection and retry.')
        return
      }
      setAuthenticated(false)
    }
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setBootError('')
      setAccount(null)
      setAuthenticated(false)
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => { loadAccount().finally(() => setBooting(false)) }, [loadAccount])

  if (booting) return <Centered><ActivityIndicator color={T.accent} /></Centered>
  if (bootError && !authenticated) return <SafeAreaView style={styles.safe}>
    <StatusBar style="light" />
    <View style={styles.authWrap}>
      <Text style={styles.brand}>Connection interrupted</Text>
      <Text style={styles.tagline}>{bootError}</Text>
      <PrimaryButton label="Retry connection" onPress={() => { setBooting(true); loadAccount().finally(() => setBooting(false)) }} />
      <PrimaryButton variant="secondary" label="Sign out on this device" onPress={async () => {
        try {
          const cleanup = await api.logout()
          setBootError('')
          setAccount(null)
          setAuthenticated(false)
          showLogoutCleanupWarning(cleanup)
        } catch (error) {
          Alert.alert('Could not sign out', error instanceof Error ? error.message : 'Please try again.')
        }
      }} />
    </View>
  </SafeAreaView>
  if (!authenticated) return <AuthScreen onAuthenticated={async () => { await loadAccount() }} />
  return <MainApp account={account} onAccount={setAccount} onSignedOut={() => { setAccount(null); setAuthenticated(false) }} />
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: () => Promise<void> }) {
  const [signup, setSignup] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [verificationEmail, setVerificationEmail] = useState('')
  const [notice, setNotice] = useState('')
  const attempt = useRef<object | null>(null)
  useEffect(() => () => { attempt.current = null }, [])

  const submit = async () => {
    // React state alone is not a synchronous lock: repeated taps can arrive
    // before the next render. A leaving screen must not publish stale credentials.
    if (attempt.current || verificationEmail) return
    const owner = {}
    attempt.current = owner
    const canCommit = () => attempt.current === owner
    setBusy(true); setError(''); setNotice('')
    try {
      if (signup) {
        const result = await api.signup(name.trim(), email.trim(), password, { canCommit })
        if (!canCommit()) return
        if (result.verificationRequired) {
          setVerificationEmail(email.trim())
          setPassword('')
          return
        }
      } else {
        await api.login(email.trim(), password, { canCommit })
      }
      if (canCommit()) await onAuthenticated()
    } catch (e) {
      if (canCommit()) {
        if (!signup && e instanceof ApiError && e.code === 'email_unverified') {
          setVerificationEmail(email.trim())
          setPassword('')
        } else {
          setError(e instanceof Error ? e.message : 'Could not continue.')
        }
      }
    } finally {
      if (canCommit()) {
        attempt.current = null
        setBusy(false)
      }
    }
  }

  const resend = async () => {
    if (attempt.current || !verificationEmail) return
    const owner = {}
    attempt.current = owner
    const canCommit = () => attempt.current === owner
    setBusy(true); setError(''); setNotice('')
    try {
      await api.resendVerification(verificationEmail)
      if (canCommit()) setNotice('If this address still needs verification, a new message will be sent. Check your inbox and spam folder.')
    } catch (e) {
      if (canCommit()) setError(e instanceof Error ? e.message : 'Could not request another email. Try again.')
    } finally {
      if (canCommit()) {
        attempt.current = null
        setBusy(false)
      }
    }
  }

  return <SafeAreaView style={styles.safe}>
    <StatusBar style="light" />
    <KeyboardAvoidingView style={styles.authWrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.logo}><Text style={styles.logoText}>M</Text></View>
      <Text style={styles.brand}>MockMate</Text>
      <Text style={styles.tagline}>Prepare with evidence. Improve every round.</Text>
      {!apiConfigured() && <Banner text="Set EXPO_PUBLIC_API_BASE to your hosted HTTPS backend before signing in." />}
      {verificationEmail ? <>
        <Text accessibilityRole="header" style={styles.cardTitle}>Check your email</Text>
        <Text style={styles.muted}>Verify your account using the email link for {verificationEmail}, then return here to sign in. No session starts until verification succeeds.</Text>
        {!!notice && <Banner text={notice} />}
        {!!error && <Text style={styles.error}>{error}</Text>}
        <PrimaryButton label="I’ve verified — sign in" disabled={busy} onPress={() => {
          if (attempt.current) return
          setEmail(verificationEmail); setVerificationEmail(''); setSignup(false)
          setError(''); setNotice(''); setPassword('')
        }} />
        <PrimaryButton label="Resend verification email" variant="secondary" busy={busy} onPress={resend} />
      </> : <>
        {signup && <Field label="Name" value={name} onChangeText={setName} placeholder="Your name" editable={!busy} />}
        <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" editable={!busy} />
        <Field label="Password" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry editable={!busy} />
        {!!error && <Text style={styles.error}>{error}</Text>}
        <PrimaryButton label={signup ? 'Create account' : 'Sign in'} onPress={submit} busy={busy} disabled={!email.trim() || !password || (signup && !name.trim())} />
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
          if (attempt.current) return
          setSignup(v => !v); setError(''); setNotice('')
        }}><Text style={styles.authSwitch}>{signup ? 'Already have an account? Sign in' : 'New to MockMate? Create account'}</Text></Pressable>
      </>}
    </KeyboardAvoidingView>
  </SafeAreaView>
}

function MainApp({ account, onAccount, onSignedOut }: { account: Account | null; onAccount: (a: Account | null) => void; onSignedOut: () => void }) {
  const ownerId = account?.user.id || ''
  const [tab, setTab] = useState<Tab>('prepare')
  const [activeSession, setActiveSession] = useState<{ session: SyncedSession; draft: SessionDraft } | null>(null)
  const [companionId, setCompanionId] = useState('')
  const [companionRestored, setCompanionRestored] = useState(false)
  const [companionRestoreError, setCompanionRestoreError] = useState('')
  const [sessions, setSessions] = useState<SyncedSession[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyError, setHistoryError] = useState('')

  useEffect(() => {
    let active = true
    setCompanionId('')
    setCompanionRestored(false)
    setCompanionRestoreError('')
    if (!ownerId) {
      setCompanionRestored(true)
      return () => { active = false }
    }
    void api.storedCompanionId(ownerId)
      .then(id => { if (active) setCompanionId(id) })
      .catch(error => {
        if (active) setCompanionRestoreError(error instanceof Error ? error.message : 'Could not restore the phone companion on this device.')
      })
      .finally(() => { if (active) setCompanionRestored(true) })
    return () => { active = false }
  }, [ownerId])

  const onCompanionChange = useCallback(async (id: string): Promise<boolean> => {
    if (id) {
      if (!ownerId) throw new ApiError('Sign in again before pairing a phone companion.')
      await api.rememberCompanionId(ownerId, id)
      setCompanionRestoreError('')
      setCompanionId(id)
      return true
    }
    setCompanionId('')
    setCompanionRestoreError('')
    const cleared = ownerId ? await api.forgetCompanionId(ownerId) : true
    if (!cleared) setCompanionRestoreError('The relay ended, but this device could not clear its saved phone-companion ID.')
    return cleared
  }, [ownerId])

  const handleSignOut = useCallback(async (): Promise<CompanionCleanupResult> => {
    const cleanup = await api.logout(ownerId, companionId)
    setCompanionId('')
    setCompanionRestoreError('')
    onSignedOut()
    return cleanup
  }, [companionId, onSignedOut, ownerId])

  const handleAccountDeleted = useCallback(async (): Promise<boolean> => {
    // api.deleteAccount notifies the root auth handler only if it cleared the
    // deleted credential; a newer login must remain authenticated.
    const cleared = ownerId ? await api.forgetCompanionId(ownerId) : true
    setCompanionId('')
    return cleared
  }, [ownerId])

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true); setHistoryError('')
    try { setSessions((await api.sessions()).sessions) }
    catch (e) { setHistoryError(e instanceof Error ? e.message : 'Could not load history.') }
    finally { setLoadingHistory(false) }
  }, [])

  useEffect(() => { if (tab === 'history') loadHistory() }, [tab, loadHistory])

  if (activeSession && account) return <SafeAreaView style={styles.safe}><StatusBar style="light" /><InterviewSession session={activeSession.session} draft={activeSession.draft} user={account.user} onEnd={updated => { setSessions(old => [updated, ...old.filter(item => item._id !== updated._id)]); setActiveSession(null); setTab('history') }} /></SafeAreaView>

  return <SafeAreaView style={styles.safe}>
    <StatusBar style="light" />
    <View style={styles.app}>
      {tab === 'prepare' && <PrepareScreen account={account} onAccount={onAccount} onCreated={(session, draft) => { setSessions(old => [session, ...old]); setActiveSession({ session, draft }) }} />}
      {tab === 'history' && <HistoryScreen sessions={sessions} loading={loadingHistory} error={historyError} onRefresh={loadHistory} />}
      {tab === 'companion' && (!companionRestored
        ? <Centered><ActivityIndicator color={T.accent} /><Text style={styles.muted}>Restoring your phone companion…</Text></Centered>
        : <CompanionScreen companionId={companionId} onCompanionChange={onCompanionChange} restoreError={companionRestoreError} />)}
      {tab === 'account' && <AccountScreen account={account} onRefresh={async () => { const a = await api.account(); onAccount(a) }} onSignOut={handleSignOut} onAccountDeleted={handleAccountDeleted} />}
      <View style={styles.tabBar}>{tabs.map(item => <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: tab === item.key }} onPress={() => setTab(item.key)} style={styles.tab}>
        <Text style={[styles.tabIcon, tab === item.key && styles.tabActive]}>{item.icon}</Text>
        <Text style={[styles.tabLabel, tab === item.key && styles.tabActive]}>{item.label}</Text>
      </Pressable>)}</View>
    </View>
  </SafeAreaView>
}

function PrepareScreen({ account, onAccount, onCreated }: { account: Account | null; onAccount: (a: Account | null) => void; onCreated: (session: SyncedSession, draft: SessionDraft) => void }) {
  const [mode, setMode] = useState<Mode>('mock')
  const [company, setCompany] = useState('')
  const [role, setRole] = useState('')
  const [objective, setObjective] = useState('')
  const [playbook, setPlaybook] = useState(account?.user.preferences?.mobilePlaybook || '')
  const [responseStyle, setResponseStyle] = useState<ResponseStyle>(account?.user.preferences?.mobileResponseStyle || 'concise')
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([])
  const [editingPlaybook, setEditingPlaybook] = useState(false)
  const [savedDefault, setSavedDefault] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const validation = useMemo(() => validateSessionDraft({ mode, company, role, objective, customInstructions: playbook, responseStyle, selectedDocumentIds }), [mode, company, role, objective, playbook, responseStyle, selectedDocumentIds])

  useEffect(() => {
    if (editingPlaybook) return
    setPlaybook(account?.user.preferences?.mobilePlaybook || '')
    setResponseStyle(account?.user.preferences?.mobileResponseStyle || 'concise')
  }, [account?.user.preferences?.mobilePlaybook, account?.user.preferences?.mobileResponseStyle, editingPlaybook])

  const saveDefault = async () => {
    setBusy(true); setError(''); setSavedDefault(false)
    try {
      // PATCH only the explicit hosted keys. Device-local values already present
      // in an account object are never echoed back into the hosted boundary.
      const preferences = { mobilePlaybook: playbook.trim(), mobileResponseStyle: responseStyle }
      const { user } = await api.updatePreferences(preferences)
      if (account) onAccount({ ...account, user })
      setSavedDefault(true)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your default playbook.') }
    finally { setBusy(false) }
  }

  const create = async () => {
    if (!validation.valid) return setError(Object.values(validation.errors)[0] as string)
    setBusy(true); setError('')
    try {
      const payload = { ...validation.draft, title: sessionTitle(validation.draft) }
      onCreated((await api.createSession(payload)).session, validation.draft)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create session.') }
    finally { setBusy(false) }
  }

  return <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <Header eyebrow="MOBILE COMPANION" title="Prepare your next round" subtitle="Set the goal, select your evidence, and practice by voice or text." />
    <View style={styles.segment}>{SESSION_MODES.map(value => <Pressable key={value} onPress={() => { setMode(value); setError('') }} style={[styles.segmentItem, mode === value && styles.segmentSelected]}>
      <Text style={[styles.segmentText, mode === value && styles.segmentTextSelected]}>{value === 'coding' ? '</> Coding' : value === 'live' ? '◉ Live' : value === 'solo' ? '◇ Solo' : '▣ Mock'}</Text>
    </Pressable>)}</View>
    <Field label="Company" value={company} onChangeText={setCompany} placeholder={mode === 'live' ? 'Required for Live' : 'Optional'} />
    <Field label={mode === 'solo' ? 'Role (optional)' : 'Role'} value={role} onChangeText={setRole} placeholder="e.g. Senior Software Engineer" />
    <Field label="Objective" value={objective} onChangeText={setObjective} placeholder="What should this session focus on?" multiline />
    <View style={styles.playbookCard}>
      <View style={styles.rowBetween}>
        <View style={styles.playbookHeading}><Text style={styles.cardTitle}>Interview Playbook</Text><Pill label={playbook.trim() ? 'ACTIVE' : 'OPTIONAL'} /></View>
        <Pressable accessibilityRole="button" onPress={() => setEditingPlaybook(v => !v)}><Text style={styles.inlineAction}>{editingPlaybook ? 'Done' : 'Edit'}</Text></Pressable>
      </View>
      <Text style={styles.muted}>Your rules for truth, tone and answer depth. They are snapshotted for this attempt—not tied to one company.</Text>
      {!editingPlaybook && <Text style={styles.playbookPreview}>{playbook.trim() || 'No custom rules yet. MockMate will use its safe interview defaults.'}</Text>}
      {editingPlaybook && <>
        <TextInput
          accessibilityLabel="Interview Playbook"
          value={playbook}
          onChangeText={value => { setPlaybook(value.slice(0, PLAYBOOK_LIMIT)); setSavedDefault(false) }}
          placeholder="Add instructions such as: answer the exact question, use my resume as truth, keep SQL answers concise…"
          placeholderTextColor={T.subtle}
          multiline
          textAlignVertical="top"
          style={[styles.input, styles.playbookInput]}
        />
        <View style={styles.rowBetween}><Text style={styles.charCount}>{playbook.length} / {PLAYBOOK_LIMIT}</Text><View style={styles.inlineActions}>
          <Pressable onPress={() => { setPlaybook(''); setSavedDefault(false) }}><Text style={styles.inlineMuted}>Clear</Text></Pressable>
          <Pressable onPress={() => { setPlaybook(STARTER_PLAYBOOK); setSavedDefault(false) }}><Text style={styles.inlineAction}>Use starter rules</Text></Pressable>
        </View></View>
      </>}
      <Text style={styles.label}>Answer depth</Text>
      <View style={styles.responseStyles}>{RESPONSE_STYLES.map(value => <Pressable key={value} onPress={() => { setResponseStyle(value); setSavedDefault(false) }} style={[styles.styleChip, responseStyle === value && styles.styleChipSelected]}>
        <Text style={[styles.styleChipText, responseStyle === value && styles.segmentTextSelected]}>{value.charAt(0).toUpperCase() + value.slice(1)}</Text>
      </Pressable>)}</View>
      <Pressable accessibilityRole="button" disabled={busy} onPress={saveDefault}><Text style={styles.saveDefault}>{savedDefault ? '✓ Saved as your default' : 'Save as my default'}</Text></Pressable>
    </View>
    <DocumentSetup selectedIds={selectedDocumentIds} onSelectedIds={setSelectedDocumentIds} onError={setError} accountId={account?.user.id || ''} />
    <Pressable style={styles.advancedHeader} onPress={() => setAdvanced(v => !v)}><Text style={styles.cardTitle}>Advanced setup</Text><Text style={styles.muted}>{advanced ? '⌃' : '⌄'}</Text></Pressable>
    {advanced && <View style={styles.card}>
      <SettingRow title="Scenario" value={mode === 'coding' ? 'Coding interview' : mode === 'live' ? 'Live interview' : mode === 'solo' ? 'Solo practice' : 'General mock'} />
      <SettingRow title="Playbook" value={playbook.trim() ? 'Active' : 'Safe defaults'} />
      <SettingRow title="Answer style" value={responseStyle.charAt(0).toUpperCase() + responseStyle.slice(1)} />
      <SettingRow title="Audio input" value="Microphone · M1" last />
    </View>}
    {!!error && <Text style={styles.error}>{error}</Text>}
    <PrimaryButton label={mode === 'mock' ? 'Start mock interview' : mode === 'solo' ? 'Start solo practice' : 'Start answer assist'} onPress={create} busy={busy} disabled={!validation.valid} />
  </ScrollView>
}

function HistoryScreen({ sessions, loading, error, onRefresh }: { sessions: SyncedSession[]; loading: boolean; error: string; onRefresh: () => void }) {
  const progress = scoreProgress(sessions.map(session => ({
    id: session._id, ts: Date.parse(session.createdAt), score: session.score?.overallScore,
    mode: session.mode === 'mock' ? 'solo' : session.mode,
    label: [session.company, session.role].filter(Boolean).join(' · ') || 'Interview practice',
  })))
  return <ScrollView contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={T.accent} />}>
    <Header eyebrow="YOUR PROGRESS" title="Session history" subtitle="Cross-device history comes from your hosted MockMate account." />
    {!!error && <Banner text={error} />}
    {!loading && !error && sessions.length === 0 && <Empty title="No sessions yet" body="Create a job goal from Prepare. Your saved practice sessions will appear here." />}
    {progress.length > 0 && <View style={styles.sessionCard}>
      <Text style={styles.cardTitle}>Your practice scores</Text>
      {progress.map(({ label, scores, change }) => <Text key={label} style={styles.muted}>{label}: {scores.map(score => (score / 10).toFixed(1)).join(' → ')} ({change > 0 ? '+' : ''}{(change / 10).toFixed(1)})</Text>)}
      <Text style={styles.sessionDate}>AI scores on varying questions. Treat them as a rough guide.</Text>
    </View>}
    {sessions.map(session => <View key={session._id} style={styles.sessionCard}>
      <View style={styles.rowBetween}><Text style={styles.cardTitle}>{session.title || sessionTitle(session)}</Text><Pill label={session.mode.toUpperCase()} /></View>
      <Text style={styles.muted}>{[session.company, session.role].filter(Boolean).join(' · ') || 'Interview practice'}</Text>
      <Text style={styles.sessionDate}>{new Date(session.createdAt).toLocaleString()}</Text>
      {typeof session.score?.overallScore === 'number' && <>
        <Text style={styles.cardTitle}>{(session.score.overallScore / 10).toFixed(1)} / 10</Text>
        {!!session.score.summary && <Text style={styles.muted}>{session.score.summary}</Text>}
        {session.score.improvements?.map(item => <Text key={item} style={styles.muted}>• {item}</Text>)}
      </>}
    </View>)}
  </ScrollView>
}

function CompanionScreen({ companionId, onCompanionChange, restoreError }: { companionId: string; onCompanionChange: (id: string) => Promise<boolean>; restoreError: string }) {
  const [pairCode, setPairCode] = useState('')
  const [snapshot, setSnapshot] = useState<LiveCompanionSnapshot | null>(null)
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pollError, setPollError] = useState('')
  const [notice, setNotice] = useState('')
  const [ended, setEnded] = useState(false)
  const [showFullAnswer, setShowFullAnswer] = useState(false)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setForeground(state === 'active'))
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    if (!companionId || !foreground) return
    let alive = true
    let endedByServer = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | null = null
    const poll = async () => {
      controller = new AbortController()
      try {
        const next = await api.companionState(companionId, controller.signal)
        if (!alive) return
        if (next.status === 'expired') {
          endedByServer = true
          setEnded(true)
          setPollError('This phone-companion code expired before it was paired. Create a fresh code on desktop.')
          void onCompanionChange('')
          return
        }
        setSnapshot(next.snapshot)
        setPollError('')
      } catch (cause) {
        if (!alive || controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 404) {
          endedByServer = true
          setEnded(true)
          setSnapshot(null)
          setPollError('The desktop companion ended or expired. Pair again when the next Live session starts.')
          void onCompanionChange('')
          return
        }
        setPollError(cause instanceof Error ? cause.message : 'Live hints are temporarily unavailable. Reconnecting…')
      } finally {
        if (alive && !endedByServer) timer = setTimeout(poll, 1500)
      }
    }
    void poll()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      controller?.abort()
    }
  }, [companionId, foreground, onCompanionChange])

  const pair = async () => {
    if (!isValidCompanionCode(pairCode)) {
      setError('Enter the 12-character code shown by MockMate Live on your computer.')
      return
    }
    setBusy(true); setError(''); setPollError(''); setNotice('')
    try {
      const result = await api.pairCompanion(pairCode)
      setPairCode('')
      try {
        await onCompanionChange(result.companionId)
      } catch {
        let relayStopped = false
        try { await api.endCompanion(result.companionId); relayStopped = true }
        catch (cleanupError) { relayStopped = cleanupError instanceof ApiError && cleanupError.status === 404 }
        let localIdCleared = false
        try { localIdCleared = await onCompanionChange('') } catch {}
        setSnapshot(null)
        const cleanupMessage = relayStopped
          ? 'The relay was stopped.'
          : 'Stop sharing on desktop; an unreachable relay expires within two hours.'
        const storageMessage = localIdCleared
          ? ''
          : ' This device could not clear a possibly saved ID, which may reappear after relaunch.'
        throw new Error(`This phone could not securely save the pairing. ${cleanupMessage}${storageMessage} Check device secure storage and create a fresh desktop code.`)
      }
      setSnapshot(result.snapshot)
      setEnded(false)
      setShowFullAnswer(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not pair with the desktop session.')
    } finally { setBusy(false) }
  }

  const disconnect = async () => {
    if (!companionId || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const cleanup = await stopAndClearCompanion(companionId, api.endCompanion, () => onCompanionChange(''))
      setSnapshot(null); setEnded(false)
      if (cleanup.relayStopped && cleanup.companionIdCleared) {
        setNotice('Phone companion stopped. The latest shared hint was deleted and this device’s saved pairing was cleared.')
      } else if (!cleanup.relayStopped && cleanup.companionIdCleared) {
        setError('This phone was disconnected, but MockMate could not confirm relay deletion. Stop sharing on desktop; an unreachable relay expires within two hours.')
      } else if (cleanup.relayStopped) {
        setError('The relay ended, but secure storage could not clear the saved pairing ID. It may reappear after relaunch; MockMate will detect if the relay has already ended.')
      } else {
        setError('This phone was disconnected, but MockMate could not confirm relay deletion or clear the saved pairing ID. Stop sharing on desktop; an unreachable relay expires within two hours.')
      }
    } finally { setBusy(false) }
  }

  const hint = snapshot?.hint
  const answer = hint?.fullAnswer || ''
  return <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <Header eyebrow="PHONE COMPANION" title={companionId ? 'Live interview hints' : 'Pair with desktop Live'} subtitle="Keep Zoom, Teams, or Meet on the computer. The desktop captures the permitted audio source; this phone receives private text hints only, never captures call audio, and never receives the desktop recording files." />
    {!!restoreError && <Banner text={`${restoreError} If an earlier pairing is still active, stop it on desktop; the relay expires within two hours.`} />}

    {!companionId ? <>
      <View style={styles.consentCard}>
        <Text style={styles.cardTitle}>How pairing works</Text>
        <Text style={styles.muted}>1  Start Live on desktop and tap Phone → Create pairing code.</Text>
        <Text style={styles.muted}>2  Sign in to the same hosted MockMate account here and enter the one-time code.</Text>
        <Text style={styles.muted}>3  Keep this screen open to see each current question and its private hint.</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Privacy by design</Text>
        <Text style={styles.muted}>Only the latest interviewer question and allowlisted AI hint fields are relayed over the authenticated HTTPS API. No recording media, meeting audio, full transcript, résumé, profile, or screen capture is sent to this phone; desktop recording files stay on the computer. The relay is deleted when desktop Live ends, you tap Stop here, or the account is deleted; it expires after two hours if cleanup cannot reach the server.</Text>
      </View>
      <Field label="12-character desktop code" value={pairCode} onChangeText={value => { setPairCode(normalizeCompanionCode(value)); setError(''); setEnded(false) }} placeholder="ABCD-EFGH-JK23" autoCapitalize="characters" autoCorrect={false} maxLength={14} />
      <PrimaryButton label="Pair phone" onPress={pair} busy={busy} disabled={!isValidCompanionCode(pairCode)} />
      {!!error && <Text style={styles.error}>{error}</Text>}
      {!!pollError && <Banner text={pollError} />}
      {!!notice && <Banner text={notice} />}
      {ended && !pollError && <Banner text="The previous desktop companion has ended. Enter a new code to connect again." />}
    </> : <>
      <View style={styles.consentCard}>
        <View style={styles.rowBetween}><Text style={styles.cardTitle}>Private companion</Text><Pill label={foreground ? 'CONNECTED' : 'PAUSED'} /></View>
        <Text style={styles.muted}>{foreground ? 'Live hints refresh while MockMate is open on this phone.' : 'Hint refresh pauses while this app is in the background.'}</Text>
      </View>
      {!snapshot && <Empty title="Waiting for the next question" body="Your computer is paired. When desktop Live commits an interviewer question, the latest hint will appear here." />}
      {snapshot && <View style={styles.sessionCard}>
        <View style={styles.rowBetween}><Pill label={snapshot.status === 'thinking' ? 'THINKING' : snapshot.status === 'failed' ? 'RETRY ON DESKTOP' : snapshot.status === 'ready' ? 'HINT READY' : 'LISTENING'} /><Text style={styles.sessionDate}>{snapshot.updatedAt ? new Date(snapshot.updatedAt).toLocaleTimeString() : ''}</Text></View>
        <Text style={styles.label}>CURRENT QUESTION</Text>
        <Text selectable style={styles.companionQuestion}>{snapshot.question}</Text>
        {snapshot.status === 'thinking' && <View style={styles.companionStatus}><ActivityIndicator color={T.accent} /><Text style={styles.muted}>Generating hint on desktop…</Text></View>}
        {snapshot.status === 'waiting' && <Text style={styles.muted}>Waiting for a hint from desktop.</Text>}
        {snapshot.status === 'failed' && <Banner text="The desktop could not complete this hint. Retry the question from the computer." />}
        {!!hint?.opener && <View style={styles.companionSection}><Text style={styles.label}>SUGGESTED OPENER</Text><Text selectable style={styles.companionText}>{hint.opener}</Text></View>}
        {!!hint?.keyPoints?.length && <View style={styles.companionSection}><Text style={styles.label}>KEY POINTS</Text>{hint.keyPoints.map((point, index) => <Text key={`${index}-${point}`} selectable style={styles.companionBullet}>•  {point}</Text>)}</View>}
        {!!hint?.watchOut && <View style={styles.companionWatch}><Text style={styles.label}>WATCH OUT</Text><Text selectable style={styles.companionText}>{hint.watchOut}</Text></View>}
        {!!answer && <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showFullAnswer }} onPress={() => setShowFullAnswer(value => !value)}><Text style={styles.inlineAction}>{showFullAnswer ? 'Hide full suggestion' : 'Show full suggestion'}</Text></Pressable>
          {showFullAnswer && <Text selectable style={styles.companionFullAnswer}>{answer}{hint?.incomplete ? '\n\nIncomplete — verify on desktop.' : ''}</Text>}
        </>}
      </View>}
      {!!pollError && <Banner text={pollError} />}
      {!!error && <Text style={styles.error}>{error}</Text>}
      <PrimaryButton variant="secondary" label="Stop phone companion and delete shared hint" onPress={disconnect} busy={busy} />
    </>}
  </ScrollView>
}

function AccountScreen({ account, onRefresh, onSignOut, onAccountDeleted }: { account: Account | null; onRefresh: () => Promise<void>; onSignOut: () => Promise<CompanionCleanupResult>; onAccountDeleted: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false)
  const seconds = account?.usage?.sttSeconds || 0
  const cap = account?.limits?.sttSeconds
  return <ScrollView contentContainerStyle={styles.page}>
    <Header eyebrow="ACCOUNT" title={account?.user.name || 'MockMate user'} subtitle={account?.user.email || ''} />
    <View style={styles.profileCard}><View style={styles.avatar}><Text style={styles.avatarText}>{(account?.user.name || account?.user.email || 'M')[0]?.toUpperCase()}</Text></View><View><Pill label={(account?.plan || 'free').toUpperCase()} /><Text style={styles.muted}>Shared account</Text></View></View>
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Current-period usage</Text>
      <Metric label="AI responses" value={`${account?.usage?.llmCalls || 0}${account?.limits?.llmCalls == null ? '' : ` / ${account.limits.llmCalls}`}`} />
      <Metric label="Transcription" value={`${Math.round(seconds / 60)} min${cap == null ? '' : ` / ${Math.round(cap / 60)} min`}`} />
    </View>
    {account?.user.id && <LocalRecordingLibrary ownerId={account.user.id} language={account.user.language} />}
    <PrimaryButton variant="secondary" label="Refresh account" onPress={async () => { setBusy(true); try { await onRefresh() } finally { setBusy(false) } }} busy={busy} />
    <PrimaryButton variant="danger" label="Sign out" onPress={async () => {
      setBusy(true)
      try {
        const cleanup = await onSignOut()
        showLogoutCleanupWarning(cleanup)
      } catch (error) {
        Alert.alert('Could not sign out', error instanceof Error ? error.message : 'Please try again.')
      } finally { setBusy(false) }
    }} busy={busy} />
    <Pressable accessibilityRole="button" onPress={() => Alert.alert(
      'Permanently delete account?',
      'Your account, hosted documents, session history, active phone-companion relays, and this account’s recordings in MockMate local storage will be deleted. Any OS-level backup copy is controlled by your device settings. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete account', style: 'destructive', onPress: async () => {
          setBusy(true)
          try {
            const deletion = await api.deleteAccount()
            let localRecordingsRemoved = true
            if (account?.user.id) {
              try { await localRecordingStore.deleteAll(account.user.id) }
              catch { localRecordingsRemoved = false }
            }
            const companionIdRemoved = await onAccountDeleted()
            const localCleanupWarnings = [
              deletion.localCredentialCleanupRequired && 'MockMate could not confirm removal of the deleted account’s saved sign-in from secure storage. Clear MockMate app storage through device settings before another account uses this installation.',
              !localRecordingsRemoved && 'MockMate could not remove every local audio file. Clear MockMate app storage through device settings before another account uses this installation.',
              !companionIdRemoved && 'MockMate could not clear the saved phone-companion ID from secure storage.',
            ].filter(Boolean)
            if (localCleanupWarnings.length) Alert.alert('Account deleted; local cleanup incomplete', `${localCleanupWarnings.join(' ')} Device backup copies, if any, remain governed by your OS settings.`)
          } catch (error) { Alert.alert('Could not delete account', error instanceof Error ? error.message : 'Please try again.') }
          finally { setBusy(false) }
        } },
      ],
    )}><Text style={styles.deleteAccount}>Delete account and data</Text></Pressable>
  </ScrollView>
}

function Header({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) {
  return <View style={styles.header}><Text style={styles.eyebrow}>{eyebrow}</Text><Text style={styles.title}>{title}</Text><Text style={styles.subtitle}>{subtitle}</Text></View>
}

function Field(props: React.ComponentProps<typeof TextInput> & { label: string }) {
  const { label, multiline, ...inputProps } = props
  return <View style={styles.fieldWrap}><Text style={styles.label}>{label}</Text><TextInput {...inputProps} multiline={multiline} placeholderTextColor={T.subtle} style={[styles.input, multiline && styles.multiline]} /></View>
}

function PrimaryButton({ label, onPress, disabled, busy, variant = 'primary' }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; variant?: 'primary' | 'secondary' | 'danger' }) {
  return <Pressable accessibilityRole="button" disabled={disabled || busy} onPress={onPress} style={[styles.button, variant === 'secondary' && styles.buttonSecondary, variant === 'danger' && styles.buttonDanger, (disabled || busy) && styles.buttonDisabled]}>
    {busy ? <ActivityIndicator color={T.text} /> : <Text style={[styles.buttonText, variant === 'secondary' && styles.buttonSecondaryText]}>{label}</Text>}
  </Pressable>
}

function SettingRow({ title, value, last }: { title: string; value: string; last?: boolean }) { return <View style={[styles.setting, last && styles.settingLast]}><Text style={styles.settingTitle}>{title}</Text><Text style={styles.muted}>{value}</Text></View> }
function Metric({ label, value }: { label: string; value: string }) { return <View style={styles.metric}><Text style={styles.muted}>{label}</Text><Text style={styles.metricValue}>{value}</Text></View> }
function Pill({ label }: { label: string }) { return <View style={styles.pill}><Text style={styles.pillText}>{label}</Text></View> }
function Banner({ text }: { text: string }) { return <View style={styles.banner}><Text style={styles.bannerText}>{text}</Text></View> }
function Empty({ title, body }: { title: string; body: string }) { return <View style={styles.empty}><Text style={styles.cardTitle}>{title}</Text><Text style={styles.muted}>{body}</Text></View> }
function Centered({ children }: { children: React.ReactNode }) { return <SafeAreaView style={styles.centered}><StatusBar style="light" />{children}</SafeAreaView> }

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: T.bg }, centered: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: T.bg },
  authWrap: { flex: 1, justifyContent: 'center', padding: 28, gap: 16 }, logo: { width: 62, height: 62, borderRadius: 20, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' }, logoText: { color: '#041311', fontSize: 32, fontWeight: '900' },
  brand: { color: T.text, fontSize: 32, fontWeight: '800', textAlign: 'center' }, tagline: { color: T.muted, fontSize: 15, textAlign: 'center', marginBottom: 12 }, authSwitch: { color: T.accent, textAlign: 'center', fontWeight: '700', padding: 8 },
  app: { flex: 1 }, page: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 120, gap: 16 }, header: { gap: 5, marginBottom: 4 }, eyebrow: { color: T.accent, fontSize: 12, fontWeight: '800', letterSpacing: 2 }, title: { color: T.text, fontSize: 28, fontWeight: '800' }, subtitle: { color: T.muted, fontSize: 15, lineHeight: 21 },
  deleteAccount: { color: T.danger, textAlign: 'center', padding: 12, fontWeight: '700' },
  segment: { flexDirection: 'row', padding: 5, backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: 999 }, segmentItem: { flex: 1, alignItems: 'center', paddingVertical: 11, paddingHorizontal: 2, borderRadius: 999 }, segmentSelected: { backgroundColor: 'rgba(20,184,166,0.16)', borderColor: T.accentDeep, borderWidth: 1 }, segmentText: { color: T.muted, fontWeight: '700', fontSize: 12 }, segmentTextSelected: { color: T.accent },
  fieldWrap: { gap: 7 }, label: { color: T.muted, fontSize: 13, fontWeight: '700', letterSpacing: 0.5 }, input: { color: T.text, backgroundColor: T.surface, borderColor: T.borderStrong, borderWidth: 1, borderRadius: T.controlRadius, paddingHorizontal: 15, paddingVertical: 14, fontSize: 16 }, multiline: { minHeight: 90, textAlignVertical: 'top' },
  button: { minHeight: 54, borderRadius: T.controlRadius, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 }, buttonSecondary: { backgroundColor: 'transparent', borderColor: T.accent, borderWidth: 1 }, buttonDanger: { backgroundColor: 'rgba(244,63,94,0.14)', borderColor: 'rgba(244,63,94,0.42)', borderWidth: 1 }, buttonDisabled: { opacity: 0.42 }, buttonText: { color: '#041311', fontSize: 16, fontWeight: '800' }, buttonSecondaryText: { color: T.accent },
  advancedHeader: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: T.controlRadius, padding: 17 }, card: { backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: T.radius, padding: 18, gap: 2 }, consentCard: { backgroundColor: 'rgba(20,184,166,0.07)', borderColor: 'rgba(20,184,166,0.25)', borderWidth: 1, borderRadius: T.radius, padding: 18, gap: 4 }, cardTitle: { color: T.text, fontSize: 17, fontWeight: '800' }, muted: { color: T.muted, fontSize: 14, lineHeight: 20 }, error: { color: T.danger, fontSize: 14 },
  playbookCard: { backgroundColor: 'rgba(20,184,166,0.07)', borderColor: 'rgba(20,184,166,0.28)', borderWidth: 1, borderRadius: T.radius, padding: 18, gap: 13 }, playbookHeading: { flexDirection: 'row', alignItems: 'center', gap: 9 }, playbookPreview: { color: T.text, fontSize: 14, lineHeight: 21, backgroundColor: 'rgba(0,0,0,0.18)', padding: 13, borderRadius: 11 }, playbookInput: { minHeight: 210, lineHeight: 21 }, charCount: { color: T.subtle, fontSize: 12 }, inlineActions: { flexDirection: 'row', gap: 18 }, inlineAction: { color: T.accent, fontWeight: '800' }, inlineMuted: { color: T.muted, fontWeight: '700' }, saveDefault: { color: T.accent, fontWeight: '800', paddingVertical: 3 }, responseStyles: { flexDirection: 'row', gap: 8 }, styleChip: { flex: 1, alignItems: 'center', borderRadius: 999, borderColor: T.borderStrong, borderWidth: 1, paddingVertical: 9 }, styleChipSelected: { borderColor: T.accent, backgroundColor: 'rgba(20,184,166,0.13)' }, styleChipText: { color: T.muted, fontWeight: '700', fontSize: 12 },
  setting: { paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: T.border }, settingLast: { borderBottomWidth: 0 }, settingTitle: { color: T.text, fontSize: 15, fontWeight: '700' }, step: { color: T.text, fontSize: 15, lineHeight: 28 },
  sessionCard: { backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: T.radius, padding: 18, gap: 8 }, companionQuestion: { color: T.text, fontSize: 19, fontWeight: '700', lineHeight: 27 }, companionStatus: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }, companionSection: { gap: 7, marginTop: 6 }, companionText: { color: T.text, fontSize: 15, lineHeight: 23 }, companionBullet: { color: T.text, fontSize: 15, lineHeight: 22, paddingLeft: 2 }, companionWatch: { gap: 7, marginTop: 6, padding: 12, borderRadius: 10, backgroundColor: 'rgba(245,158,11,0.10)', borderColor: 'rgba(245,158,11,0.28)', borderWidth: 1 }, companionFullAnswer: { color: T.text, fontSize: 15, lineHeight: 23, padding: 12, backgroundColor: 'rgba(0,0,0,0.18)', borderRadius: 10 }, rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }, sessionDate: { color: T.subtle, fontSize: 12 }, pill: { borderRadius: 999, borderColor: T.accentDeep, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start', backgroundColor: 'rgba(20,184,166,0.10)' }, pillText: { color: T.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: T.radius, padding: 18 }, avatar: { width: 58, height: 58, borderRadius: 18, backgroundColor: T.accentDeep, alignItems: 'center', justifyContent: 'center' }, avatarText: { color: T.text, fontSize: 26, fontWeight: '800' }, metric: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12, borderBottomColor: T.border, borderBottomWidth: 1 }, metricValue: { color: T.text, fontWeight: '800' },
  banner: { backgroundColor: 'rgba(245,158,11,0.10)', borderColor: 'rgba(245,158,11,0.30)', borderWidth: 1, borderRadius: T.controlRadius, padding: 13 }, bannerText: { color: '#FCD34D', lineHeight: 20 }, empty: { backgroundColor: T.surface, borderColor: T.border, borderWidth: 1, borderRadius: T.radius, padding: 24, gap: 7, alignItems: 'center' },
  tabBar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', backgroundColor: 'rgba(8,8,12,0.98)', borderTopColor: T.border, borderTopWidth: 1, paddingTop: 9, paddingBottom: Platform.OS === 'ios' ? 10 : 12 }, tab: { flex: 1, alignItems: 'center', gap: 2 }, tabIcon: { color: T.subtle, fontSize: 23 }, tabLabel: { color: T.subtle, fontSize: 10, fontWeight: '700' }, tabActive: { color: T.accent },
})
