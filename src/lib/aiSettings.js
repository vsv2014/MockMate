// Account-scoped, device-local AI preferences shared by Settings, Live and
// screenshot analysis. Hosted mobile preferences have a separate explicit boundary.
import { getScopedItem, setScopedItem } from './accountScope'
import {
  PREFERENCE_DEFAULTS,
  PREFERENCE_STORAGE_KEYS,
  RESPONSE_STYLE_VALUES,
  normalizeAnswerStyle,
  normalizeAutoSkip,
  normalizeDocThreshold,
  normalizeScreenshotSpeed,
} from '../../shared/preferences/index.js'

const get = (k, d) => getScopedItem(k, d)
const set = (k, v) => setScopedItem(k, v)

export const ANSWER_STYLE_KEY = PREFERENCE_STORAGE_KEYS.answerStyle
export const ANSWER_STYLE_DEFAULT = PREFERENCE_DEFAULTS.answerStyle
export const getAnswerStyle = () => normalizeAnswerStyle(get(ANSWER_STYLE_KEY, ANSWER_STYLE_DEFAULT))
export const setAnswerStyle = v => {
  if (RESPONSE_STYLE_VALUES.includes(v)) set(ANSWER_STYLE_KEY, v)
}

export const getScreenshotSpeed = () => normalizeScreenshotSpeed(
  get(PREFERENCE_STORAGE_KEYS.screenshotSpeed, PREFERENCE_DEFAULTS.screenshotSpeed),
)
export const setScreenshotSpeed = v => {
  if (['fast', 'quality'].includes(v)) set(PREFERENCE_STORAGE_KEYS.screenshotSpeed, v)
}
export const screenshotStyle = () => (getScreenshotSpeed() === 'fast' ? 'concise' : 'balanced')

export const getAutoSkip = () => normalizeAutoSkip(
  get(PREFERENCE_STORAGE_KEYS.autoSkip, PREFERENCE_DEFAULTS.autoSkip),
) === 'on'
export const setAutoSkip = on => set(PREFERENCE_STORAGE_KEYS.autoSkip, on ? 'on' : 'off')

export const getDocThreshold = () => normalizeDocThreshold(
  get(PREFERENCE_STORAGE_KEYS.docThreshold, String(PREFERENCE_DEFAULTS.docThreshold)),
)
export const setDocThreshold = v => set(PREFERENCE_STORAGE_KEYS.docThreshold, String(v))
