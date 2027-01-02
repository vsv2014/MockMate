// Shared design tokens — Deep Teal-Black & Teal-Emerald Glass system.
// Neutrals are tinted to the logo ramp (public/icon.svg: #050d12 → #0a1a20) so the
// app, docs site (public/docs/assets/docs.css) and landing share one brand surface.
// Pairs geometric display headings (Kanit) with high-legibility UI/teleprompter sans
// (Inter / Segoe UI Variable Text) and developer monospace (Cascadia Code / JetBrains Mono).
export const T = {
  bg:           '#050D12',
  surface1:     '#0A1A20',
  surface2:     '#10262E',
  border:       'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.13)',
  text1:        '#F3F5F8',
  text2:        '#9DB4AE', // teal-gray muted (8.1:1 on surface1)
  text3:        '#8AA79D', // WCAG AA lifted (~6.8:1 on surface1) for 10-12px hints
  accent:       'linear-gradient(135deg, #14B8A6 0%, #10B981 100%)',
  accentFrom:   '#14B8A6',
  accentTo:     '#10B981',
  onAccent:     '#082519',
  accentSoft:   'rgba(20,184,166,0.14)',
  accentBorder: 'rgba(20,184,166,0.38)',
  answerBg:           'rgba(13, 22, 29, 0.96)',
  answerBorder:       'rgba(20, 184, 166, 0.34)',
  resumeAnswerBg:     'rgba(7, 29, 20, 0.96)',
  resumeAnswerBorder: 'rgba(34, 197, 94, 0.34)',
  danger:       '#F43F5E',
  warn:         '#F59E0B',
  warning:      '#F59E0B',
  success:      '#10B981',
  rCard:        14,
  rCtrl:        10,
  cardShadow:    'inset 0 1px 0 0 rgba(255,255,255,0.07), 0 8px 24px -6px rgba(0,0,0,0.42)',
  overlayShadow: '0 20px 50px rgba(0,0,0,0.75), 0 0 0 1px rgba(0,0,0,0.85), inset 0 1px 0 0 rgba(255,255,255,0.14)',
  font:         "'Inter', 'Segoe UI Variable Text', 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, sans-serif",
  fontDisplay:  "'Kanit', 'Segoe UI Variable Display', system-ui, -apple-system, sans-serif",
  fontMono:     "'Cascadia Code', 'JetBrains Mono', 'Consolas', 'SFMono-Regular', monospace",
}

export const workspaceTheme = {
  ...T,
  bg: '#0B100D',
  rail: '#111915',
  surface1: '#16211B',
  surface2: '#202E26',
  border: '#34473C',
  borderStrong: '#526A5B',
  text1: '#EFF6F1',
  text2: '#B9CBBF',
  text3: '#A0B4A7',
  accent: '#67E8A5',
  accentFrom: '#67E8A5',
  accentSoft: 'rgba(103,232,165,0.13)',
  accentBorder: 'rgba(103,232,165,0.42)',
  focus: '#B8DDFF',
  success: '#67E8A5',
  warn: '#FCD68A',
  warning: '#FCD68A',
  danger: '#FCA5A5',
  cardShadow: 'none',
}

export const overlayTheme = {
  ...workspaceTheme,
  answerBg: '#14251B',
  answerBorder: '#38634A',
  resumeAnswerBg: '#12291D',
  resumeAnswerBorder: '#437257',
}
