import {
  MAX_RESUME_JSON_BYTES,
  parseReactiveResumeJSON,
  type ReactiveResumePreview,
} from '../../../shared/reactiveResumeImport.js'

export type ReactiveResumeFile = {
  info(): { exists?: boolean; size?: number }
  text(): Promise<string>
}

/** Read and parse a picked file without uploading or saving it. */
export async function readReactiveResumePreview(file: ReactiveResumeFile): Promise<ReactiveResumePreview> {
  const info = file.info()
  if (info?.exists === false) throw new Error('The selected résumé file could not be read.')
  const size = Number(info?.size)
  if (Number.isFinite(size) && size > MAX_RESUME_JSON_BYTES) {
    throw new Error('Résumé JSON is too large. Choose a file under 1 MB.')
  }
  return parseReactiveResumeJSON(await file.text())
}
