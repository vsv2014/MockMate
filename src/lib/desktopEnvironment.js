const isLocalDevApp = Boolean(import.meta.env?.DEV)
  && typeof window !== 'undefined'
  && /^(localhost|127\.0\.0\.1)$/i.test(window.location?.hostname || '')
export const inElectron = typeof window !== 'undefined' && (
  !!window.electronAPI?.isElectron
  || isLocalDevApp
)
export const isLinux = typeof window !== 'undefined' && window.electronAPI?.platform === 'linux'
