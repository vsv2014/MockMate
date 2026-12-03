export function readyRoomVoiceAction({ status, active, audioSource }) {
  if (status === 'listening') {
    return { action: 'stop', label: active ? 'Stop voice test' : 'Cancel voice test', disabled: false }
  }
  if (status === 'finishing') {
    return { action: null, label: 'Waiting for transcript…', disabled: true }
  }
  const label = status === 'passed'
    ? 'Run test again'
    : audioSource === 'microphone' ? 'Test microphone' : 'Test system audio'
  return { action: 'start', label, disabled: false }
}
