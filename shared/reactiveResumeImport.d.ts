export const MAX_RESUME_JSON_BYTES: number
export const MAX_IMPORTED_RESUME_CHARS: number

export type ReactiveResumePreview = {
  text: string
  source: 'reactive-resume-json'
}

export function parseReactiveResumeJSON(raw: string): ReactiveResumePreview
