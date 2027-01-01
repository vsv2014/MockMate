# Managed SaaS vs BYOK — research note and decision

**Decision (2026-12-22): BYOK is the default and preferred path. Managed mode
stays available as a prepaid, metered convenience tier — never as pooled
free-tier keys.** Both modes share the same `core.js` router; they differ in
whose key pays, who enforces budgets, and who carries the risk.

## How the two models differ in MockMate

| Axis | BYOK (default) | Managed (hosted backend, `:4000`) |
|---|---|---|
| Key location | User's device — desktop encrypted store (`userData/.env.enc`), dev `.env`, or their own server env | MockMate server env only; never shipped to clients |
| Who pays the provider | The user, directly on their provider account | The operator, so usage is metered by plan (`backend/src/plans.js`): free = 40 LLM calls/month, atomic pre-spend reservations, fail-closed if metering is unavailable |
| Budget enforcement | Provider-side limits only; plan caps bypassed by design ("the user pays the provider directly") | Hard per-request attempt budgets (`managedText` in `traceContext.js`, decremented per dispatch in `core.js`) — retries cannot overspend the reservation |
| Model policy | User configures providers/models in Settings | Server allowlists (`MOCKMATE_MANAGED_LIVE_PROVIDERS`, …) enforced after auth + cap check |
| Error guidance | "Check your key in Settings" | "Retry, or switch to your own key" — same engine, different copy per mode |
| Setup friction | Higher (user needs accounts/keys) | Zero (sign in and talk) |

## Evidence

**Economics.** Managed gateways typically add ~5–5.5% over inference list
price (e.g. credit-purchase fees), while BYOK through a gateway is often free
up to large allowances with a ~5% routing fee beyond, or flat per-request
pricing. The crossover where percentage fees start to dominate self-hosted
routing is roughly $5k–20k/month of inference spend. Casual users prefer
managed simplicity; heavy multi-model users save with BYOK because direct
provider billing replaces several subscriptions.<sup>[1][2][3]</sup>

**Routing research (why a managed layer can be worth paying for).**
FrugalGPT's learned cascade matched GPT-4-class quality at up to 98% lower
cost, and RouteLLM cut routed cost ~85% on MT-Bench at 95% of GPT-4
performance — but both require a learned scorer or preference data to know
when a cheap answer is good enough.<sup>[4][5]</sup> MockMate's deterministic
playbook routing, measured-TTFT tie-breaks, proactive quota headers, and
frugal retry are the no-training version of the same economics, and they work
identically in both modes.

**Reliability/speed.** A well-run managed layer buys measurable failover
(Vercel reports automatic fallback rescuing ~3.5% of production requests at
sub-20ms overhead), but a self-hosted proxy puts its datastore in the request
path — slow queries then slow every model call.<sup>[6]</sup>

**Security.** The 2026 empirical study *Mind your key* (arXiv:2606.12212)
found 282 of 444 LLM apps exposed exploitable credentials: 19% plaintext keys
in traffic, 33% unauthenticated backends functioning as open relays.<sup>[7]</sup>
Recommended pattern: server-side proxy, authenticated caller, actually
short-lived scoped tokens, per-user spend caps.<sup>[8]</sup> MockMate's
desktop BYOK avoids the embedded-key pattern structurally (encrypted on-device
store, loopback-only local API with Origin + Host guards, `server.js`); the
managed backend requires auth before metering/routing (`backend/server.js`).

**Privacy.** In managed mode the operator's server transits prompts containing
resumes, transcripts, and screen text. Zero-data-retention only holds if it
spans gateway, caches, and provider together — securing one layer while
another logs content is the standard failure.<sup>[9][10]</sup> MockMate's
diagnostics are content-free by design (no request/response text in
`providerDiagnostic`); keep it that way, and treat any future request logging
as sensitive data.

Gateway routing is where this is easiest to get wrong, because a gateway fans
one request out to providers the user never chose. OpenRouter's
`provider.data_collection` defaults to `"allow"`, so an unpinned request that
contains a résumé may reach a provider that stores and trains on it. Every
gateway request from `api/_lib/core.js` therefore merges
`{data_collection:"deny", zdr:true}` from `shared/policy/providerPrivacy.js`
before it is sent (documented at
<https://openrouter.ai/docs/features/provider-routing>); direct-provider
requests never carry the key. An explicit caller preference wins over the
default, and `shared/policy/providerPrivacy.test.js` plus
`api/_lib/providerTest.test.js` assert both the wire format and the
direct-provider exemption. This narrows the risk, it does not eliminate it: no
gateway can guarantee what every downstream provider it filters for actually
does, so the user-facing copy in `src/ApiKeys.jsx` says so rather than implying
a guarantee. Shared-cache note: one org credential pools the prompt
cache across tenants — good economics (stable system prefix served from cache
for everyone), but published timing attacks reconstruct prompts from shared
caches with high success in lab settings; Anthropic/OpenAI isolate caches per
organization, so the residual risk sits inside the operator's own org. Keeping
volatile/user content *after* the cached stable block (the current layout)
limits what a shared prefix reveals.<sup>[11][12]</sup>

**Compliance — the binding constraint.** Provider terms draw a bright line:
building a *product* on your own key for end users is allowed; selling raw
access is not. OpenAI's agreement (§2.2) permits integrating the API into
customer applications for end users, while §3.1 bans reselling/leasing account
access or sharing credentials between users, and §3.3 bans buying/selling/
transferring API keys and circumventing usage limits. Anthropic's commercial
terms likewise ban resale except as expressly approved, and you are
responsible for all activity under your account.<sup>[13][14][15]</sup>
Consequences for operations:

- **Never pool free-tier or consumer-plan keys across users.** That is both
  key-sharing and limit circumvention; one suspension stops every user.
- Managed keys must be paid-tier product keys on the operator's own contracts,
  with prepaid caps (MockMate's reservation metering) so end-user abuse or a
  runaway loop cannot create unpayable provider bills.
- Describe managed usage honestly as the MockMate product, priced at cost
  plus margin — not as pass-through provider access.

## Guardrails checklist (already encoded)

- [x] BYOK default; managed keys never packaged into installers (`.env.example`
      warnings, `docs/SECRET_ROTATION.md`).
- [x] Managed startup warning restating paid-keys-only (backend boot log).
- [x] Prepaid atomic reservations + fail-closed metering; BYOK bypasses caps.
- [x] Auth required before any managed routing; no unauthenticated relay.
- [x] Content-free diagnostics; loopback local API with Origin + Host guards.
- [x] Proactive quota headers route around exhaustion before predictable 429s;
      headroom surfaces in Settings routing and the Live budget gauge.
- [x] Every OpenRouter request body pins `provider.data_collection = "deny"`
      (`api/_lib/core.js` `openRouterDataPolicy` / `withOpenRouterDataPolicy`,
      applied at all five request-shaping sites: readiness probe, `completeJSON`,
      `streamText`, `visionComplete` and the vision text-repair call). OpenRouter's
      own default is `"allow"`, i.e. endpoints that may store inputs and train on
      them, and the payloads on this route are résumés, transcripts, job
      descriptions and screen text. Transport-based detection, so a user override
      via `LLM_BASE_URL` / `VISION_BASE_URL` pointing at the gateway is covered too.
      If no compliant endpoint exists the request is rejected and the router falls
      back or errors typed — the policy is never relaxed to keep a session alive,
      and a free route is never swapped for a paid model. Regression tests:
      `api/_lib/openRouterPolicy.test.js` (7 cases, 2027-01-01).
- [ ] Before any public managed launch: provider-side spend limits/alerts on
      every managed key, abuse/rate policy per account, and a retention/ZDR
      statement covering gateway + caches + providers (see evidence above).

## References

1. Zentor — BYOK AI platform guide 2026: https://zentor.ai/blog/byok-ai-platform-2026-guide
2. Codenote — LLM API gateway comparison (markup/billing): https://codenote.net/en/posts/llm-api-gateway-comparison-markup-billing-residency/
3. SentioGate — OpenRouter vs LLM gateway (fee crossover): https://sentiogate.com/guides/openrouter-vs-llm-gateway
4. Chen et al. — FrugalGPT (arXiv:2305.05176): https://arxiv.org/abs/2305.05176
5. Ong et al. — RouteLLM (Berkeley Sky Computing): https://sky.cs.berkeley.edu/project/routellm/
6. Vercel — Open-source AI gateways compared (fallback rescue, overhead): https://vercel.com/i/open-source-ai-gateways
7. Gao et al. — Mind your key: LLM API credential leakage in iOS apps (arXiv:2606.12212): https://arxiv.org/abs/2606.12212
8. LLM-Hacking summary of [7] (remediation pattern): https://www.llm-hacking.com/hacks/ios-llm-api-key-leakage.md/
9. LLM Gateway changelog — Zero Data Retention controls: https://llmgateway.io/changelog/zero-data-retention
10. Eden AI — Zero Data Retention for AI APIs: https://www.edenai.co/post/zero-data-retention-for-ai-apis-what-it-is-why-enterprises-need-it-and-how-to-get-it
11. SafeKV — Selective KV-cache sharing vs timing side-channels (arXiv:2508.08438): https://arxiv.org/html/2508.08438v2
12. Cache-timing audit write-up (shared-credential gateways, per-org isolation): https://hyperautomation.substack.com/p/the-cache-hit-that-told-a-stranger
13. OpenAI Services Agreement (§2.2, §3.1, §3.3): https://openai.com/policies/services-agreement/
14. Digital Applied — API reseller risk checklist (Anthropic/OpenAI clauses): https://www.digitalapplied.com/blog/ai-api-resellers-risk-checklist
15. Locus — Resell API access: what providers allow: https://paywithlocus.com/guides/resell-api-access
