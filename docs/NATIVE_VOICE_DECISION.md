# Native bidirectional voice vs. the current pipeline

**Decision: keep the current pipeline. Do not adopt native speech-to-speech.**
Investigating this was part of the competitive-evaluation audit; this document
records what was checked, against which primary sources, and what would have to
change for the answer to be different.

Verified 2027-01-01.

## What we run today

| Stage | Implementation | Cost |
| --- | --- | --- |
| Interviewer / system audio → text | Deepgram `nova-3` (fallback `nova-2`) via `src/useSystemAudio.js` → `src/lib/deepgramTransport.js` → `shared/transcriptBuffer.js` | Deepgram minutes |
| Question detection | `shared/questionCapture.js` (`question_capture_v2_bounded`) | none (local) |
| Classification / routing | `shared/interviewClassify.js` (`classify_v4_concept_taxonomy`) → `api/_lib/playbooks.js` | none (local) |
| Answer generation | `api/_lib/core.js` `streamText` / `completeJSON` over the configured text model | text tokens |
| Answer delivery | text on the overlay | none |
| Interviewer speech (Solo practice) | browser `speechSynthesis` in `src/Solo.jsx:25` | **$0** |
| Grading | `evaluateSolo` + deterministic `analyze()` + `groundedSoloGaps` | text tokens |

The important structural property: **the transcript is exactly what was
generated.** Every downstream guarantee — the classification that picks a
playbook, the answer-quality gate, `groundedSoloGaps` quoting the résumé
verbatim, the saved evaluation — reads that text. There is no lossy step
between "what the model said" and "what we grade".

## What native bidirectional audio would change

A speech-to-speech model (today: `gemini-3.8-live`, GA) takes audio in and emits
audio out in one model, with natural prosody, barge-in and lower perceived
latency. It would replace the TTS step, and could replace STT as well.

The obstacle is not maturity — `gemini-3.8-live` is generally available and is
the replacement Google names for every retired native-audio ID. The obstacle is
**grading**. MockMate's differentiator is grounded, transcript-based feedback.
If the interviewer speaks natively:

1. To grade the interview, we must transcribe the interviewer's audio back to
   text. That re-introduces the STT step we were trying to remove, and the
   transcript becomes a lossy echo of what was actually said rather than the
   exact generated string.
2. `groundedSoloGaps` verifies résumé claims by comparing verbatim quotes. An
   ASR round-trip mangles names, technologies and numbers — precisely the tokens
   that grounding checks — so either the check gets weaker or it needs fuzzy
   matching that can no longer prove a quote was real.
3. Deterministic interviewer shaping (`shared/contracts/nextFocus.js`: focus,
   follow-up depth, challenge mode, interview type, voice style) is a text
   contract, unit-tested and shared with mobile. A native-audio interviewer
   honours such instructions probabilistically, so desktop/mobile parity would
   become unpinnable.
4. Cost and failure surface both grow: audio tokens instead of free browser
   speech, plus a new provider connection with its own rate limits, retries and
   lifecycle churn — for a feature whose user-visible benefit is a nicer voice
   in practice mode, where the user is reading their own answer anyway.

Point 4 is the decisive one on its own. The user of *Live* reads answers on an
overlay; the user of *Solo practice* wants a realistic interviewer voice. Native
audio improves only the second, and it does so at the cost of the guarantee that
makes the second useful.

## What the competitor's failure actually taught us

A competitor's headline feature was built on
`gemini-live-2.5-flash-native-audio`. That model is gone:

- Vertex AI publisher model `gemini-live-2.5-flash-native-audio` — **retired
  2026-12-13**; calls return HTTP 404. Replacement: `gemini-3.8-live`.
- Gemini API Live model `gemini-2.5-flash-native-audio-preview-12-2025` —
  **shuts down 2027-03-31**; already refused to new API keys. Replacement:
  `gemini-3.8-live`.

Sources: `docs.cloud.google.com/gemini/platform/models/model-versions` and
`ai.google.dev/gemini-api/docs/deprecations`, both read 2027-01-01.

The lesson is **not** "native audio is bad". The lesson is that a demo pinned to
a preview model without a lifecycle plan decays into a 404. Our registry already
encodes this discipline for text models. It did **not** cover the Live family at
all, so the next person to try native audio would have had no warning. That gap
is now closed: `shared/modelRegistry.js` carries dated entries for the two dead
native-audio IDs, the GA `gemini-3.8-live`, and `gemini-3.8-flash-tts`, each
marked as having no MockMate call path. `shared/modelLifecyclePolicy.test.js`
asserts the chain.

That registry entry is the only code this investigation justified. Everything
else would have been a speculative rewrite.

## What would reopen the decision

Revisit only if **all** of these hold:

1. There is a concrete product request for a *spoken* interviewer that the user
   listens to rather than reads, and browser `speechSynthesis` is the complaint
   (not the answer quality).
2. Grading no longer depends on the exact generated string — i.e. an accepted
   design exists for grading a native-audio interviewer, with a stated tolerance
   for ASR error in résumé quotes.
3. A measured comparison exists on the same recording: `evals/voice/corpus.mjs`
   plus at least 30 human-labelled questions across four recordings, comparing
   total user-visible errors (missed + false commits + corrections + overrides)
   and p95 latency within +50 ms. Today that corpus does not exist, so any
   adoption claim would be inconclusive by our own written rule
   (`evals/voice/README.md`).
4. The chosen model ID is in the registry as `supported`, not preview.

Until then: no new dependency, no new service, no provider call, and no claim.
