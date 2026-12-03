# Production diagnostics

MockMate writes privacy-safe structured events to `logs/diagnostics.jsonl` under the running Electron app’s `userData` directory. The path follows the installed app identity, including isolated Personal Previews. Use **Settings → Export logs** to get a bundle from the app being tested.

The logger is buffered and best-effort: renderer actions enqueue metadata, Electron flushes in the
background every 500 ms, and no logging failure is allowed to block audio, screenshots or answers.
Files rotate at 5 MB and retain four generations (about 20 MB maximum).

## Identify a backend failure

Record the exact app version, the action that failed, the error code, and the approximate time. Start with the matching event in **ARCH Operations** or the exported bundle.

| Symptom | Evidence to look for |
| --- | --- |
| Provider check fails just after saving a key | The local AI service `service_starting` and `service_ready` events identify the reload window. In older builds the save could return before the replacement service was ready. A request in that window may show a connection reset or refusal. |
| Local service fails to start | `service_start_failed` records the bind code. `EADDRINUSE` means the port was occupied. `EPERM` and `EACCES` indicate that the process could not listen on the loopback port. |
| Screenshot request fails while Live hints still answer | Compare the screenshot request ID and provider attempts. Language/output validation, rate limits, and provider availability have separate codes. A healthy text hint does not establish that the vision route is healthy. |
| Screenshot route is rate-limited | Record the request ID and reported retry delay. The route keeps the provider wait when its metadata is available. Repeated attempts before that delay cannot establish recovery. |

For release history, the Windows v1.6.8 reports cover a separate Ready Room blocking-hint `502` and screenshot `VISION_UNAVAILABLE`. Use the failing request from the installed build to establish whether it matches either issue. [Ready Room #132](https://github.com/vsv2014/MockMate/issues/132) · [Vision #130](https://github.com/vsv2014/MockMate/issues/130) · [Artemis and ARCH pilot](ARTEMIS_ARCH_COMPARISON_2026-12-03.md)

## Replay a failure

In **ARCH Operations → Execution explorer**, select a screenshot request ending in `VISION_RATE_LIMITED` and download its replay input. The input contains the case and fixture version, request ID, mode, HTTP status, error code and available retry interval. Settings' separate support bundle is installation-wide. [Replay commands](../evals/README.md#arch-operations-replay)

Operations counts a request once per provider attempt ID. It joins local service and provider events only to an unambiguous API request start in the current scope. A Live stream can fail after HTTP 200. Its timeline shows the stream outcome separately. First visible answer timing measures when the overlay commits the answer DOM, and provider first-content timing starts at the provider attempt. Hosted provider logs remain with the hosted service. Device-local account verification still governs Operations access.

## Correlation

- `sessionId` identifies a Live/Solo session.
- `requestId` identifies one API, auth or screenshot operation.
- Provider attempts include operation, provider, model, status class, duration, TTFT and usage. They also carry `attemptIndex` (0 for the first provider tried; higher values are fallbacks) and `contextChars`, the length of the JSON-serialized request messages including the system prompt. `contextChars` is a size signal, not a token count.
- Blocking JSON calls emit `request_usage` for each successful provider request in an attempt, including JSON-repair requests. `requestIndex` numbers every request in the attempt from 0, failed retries included, so a value above 0 means a retry or JSON repair happened. Token counts a provider does not return are recorded as `null` (unknown), never `0`.
- Streamed `attempt_timed_out` events carry `timeoutKind`:
  - `first_token`: no answer text before the per-provider budget, so failover runs.
  - `stall`: no new text for the stall window after the answer had started; the partial answer is kept.
- `thinking_setting_rejected` means Anthropic refused the low-latency thinking setting for a model, and the request was retried once without it.
- Live `speculative_hint` events record the early answer start: `outcome` (`started`, `claimed` or `cancelled`), `reason` and `phase` for cancellations, `leadMs` for how far ahead a claimed request started, and `ageMs` for cancelled ones. They never include question or answer text. Setting `localStorage['mm-live-early-answer']` to `'0'` disables the feature for troubleshooting.

## Covered events

- App/backend startup and shutdown
- Authentication request outcome and timeout (never the JWT)
- API route, method, mode, status and latency (never request bodies)
- Deepgram grant/fallback, socket, reconnect, confidence and degradation
- LLM attempt correlation and terminal lifecycle (success, failure, timeout or cancellation),
  including provider-family fallback counts in the final session summary
- Session question capture/reject, generation cancellation, TTFT and summary counters
- Screenshot request, dimensions, continuation/cache/outcome (never image or OCR content)
- LLM provider/model attempt, failover class, TTFT and token counts
- Model discovery/selection reason, embedding dimensions and RAG document/chunk/hit counts
- Audio source lane, model, confidence and buffered/dropped byte counts (never audio content)
- Auto-update availability/download/check/errors

## Privacy contract

Both renderer and Electron redact. The following are excluded: API keys, authorization headers,
tokens, passwords, cookies, secrets, credentials, résumé, transcripts, prompts, full answers,
screenshot/base64 data and audio. Strings, arrays, nesting, event size and queue size are bounded.

Settings provides **Export logs** and **Clear**, plus the **Product insights** inspector
(`shared/productIntelligence.js`, `src/components/ProductIntelligencePanel.jsx`; formerly labelled
"ARCH · Product Intelligence"). It summarizes redacted funnel conversion (`live_interview`,
`solo_practice`, `screen_solve`), sequence patterns (such as `overlay_resize → teleprompter_toggle`),
rage clicks, and closed-loop ARCH latency promotions (`reasoningPolicy` promoting `'balanced'` to
`'fast'` when `p95` TTFT breaches the declarative `arch/mockmate.abl.json` threshold).

- **Storage:** product-insight events stay in account-scoped local storage.
- **Rage clicks:** recorded with fixed control identifiers only (`data-pi-target`, a clean `id`, or
  `section:role`), never visible labels.
- **Breadcrumbs in logs:** these events are written to this diagnostics log, and so to exported
  bundles, only while **Include usage breadcrumbs in diagnostic logs** is on. It is off by default.
  Before 1.6.3 they were always written.

Clearing diagnostics does not delete interview history.

## Summarizing a session

`node scripts/session-report.mjs <exported bundle> [--session <id>] [--json] [--scoresheet out.csv]`
reads an exported bundle and reports each Live or Solo session:

- capture wait and time to first answer token
- incomplete answers and errors
- provider attempts, fallbacks and timeouts (by `timeoutKind`)
- reported token usage and estimated cost
- early-answer-start hits and cancellations
- speech-to-text quality

Provider rows carry no `sessionId`, so they are assigned to sessions by time. Gemini and Claude
streams do not report token usage, so cost for those comes from the provider's usage page. The
scoresheet is the Gate 0 rubric template ([`EVALS.md`](EVALS.md#gate-0-representative-live-session)).

## Future deep-debug mode

Raw transcript/question/answer capture must be a separate, explicit one-session QA mode that turns
off automatically and expires quickly. It must never be silently enabled by standard diagnostics.
