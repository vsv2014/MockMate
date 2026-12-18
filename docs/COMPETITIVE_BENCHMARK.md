# Competitive benchmark evidence

Compiled 2026-12-18 from public sources (cited). **No benchmark of MockMate
against these products has been executed** — running one requires live
accounts/tests (externally blocked). What follows is market evidence and a
test plan, not performance claims.

## Direct/adjacent competitors (evidence)

| Company | What it does | Pricing evidence | Relevance to MockMate |
|---|---|---|---|
| **Solidroad** (YC-backed) | AI video interview practice + candidate/hiring assessment | No published prices; third-party Vendr data: median contract ~$23,175/yr, low ~$14,715 (labelled third-party, checked Oct 2026) [interviewflowai.com/compare/solidroad](https://interviewflowai.com/compare/solidroad) | Closest in "interview practice" positioning; sells to hiring side too; demo-led enterprise motion |
| **Hyperbound** (YC-backed) | AI **sales** roleplay + call scoring (not SWE interviews) | Free tier (45 roleplays); paid quote-based; one2026 quote ≈$70/user/mo at 50 seats [outdoo.ai](https://www.outdoo.ai/blog/hyperbound-review-and-pricing), [hyperbound.ai/pricing](https://www.hyperbound.ai/pricing-b) | Adjacent: proves AI roleplay willingness-to-pay; different market (sales vs engineering) |
| **InterviewFlowAI** | AI role plays / video interviews | $1.99 per scored AI role play, no seats [interviewflowai.com](https://interviewflowai.com/compare/solidroad) | Micro-transaction pricing datapoint for per-rehearsal billing |
| **Cluely-style real-time assistants** | Real-time meeting/interview assistance marketed around low detectability | n/a | Different risk posture: MockMate explicitly does **not** market undetectability; Live is gated on organizer authorization. Contrast must stay visible in all materials |
| **General-purpose AI agents** (Claude Code, Codex, ChatGPT + ad-hoc prompts) | Unstructured practice with no rubric, no changed-requirement drill, no evidence-grounded scoring | subscription already paid by user | Baseline we must beat on structure/consistency — our starter skill runs *inside* these agents, so we complement where we can't beat |
| **Mock interview marketplaces** (interviewing.io, Pramp, peers) | Human mock interviews | free peer / paid pro | Human feedback quality vs cost; we win on availability/cost, lose on human warmth — say so honestly |
| **System-design learning platforms** (ByteByteGo, DesignGurus-style) | Video courses + written solutions | subscription | Content, not rehearsal; our differentiator is active rehearsal with scoring, not consumption |

## Where MockMate can materially outperform (hypotheses to test)

1. **Evidence-grounded scoring** — every score cites an exact quote from the
   answer (enforced by rehearsal engine tests). Most chat-based practice
   gives unanchored vibes. *Test:* blind A/B of scorecards vs Claude-with-
   rubric-prompt on same answers; measure inter-rater agreement.
2. **Changed-requirement drill** — mid-rehearsal requirement change with
   separate scoring of the revision. Rare in competitors' public feature
   lists. *Test:* user preference in discovery calls.
3. **Consistency** — anchored 0–5 rubrics + critical-violation cap, validated
   by 19 rehearsal tests + 12-fixture benchmark with attempt accounting.
   *Test:* same answer graded 3× — variance vs baseline agent.
4. **Authorized real-time assistance with visible ethics boundary** — Live
   requires organizer-authorization framing; no invisibility claims. Serves
   users who want compliant assistance (contrast with stealth tools).
5. **Own-the-stack rehearsal** — desktop (kits, history, recording) +
   skills (zero-install) + hosted metering: one product line, MIT core.

## Where we currently lose (be honest)

- No signed installers, no macOS/Linux build → trust gap vs polished SaaS.
- Zero users/reviews/social proof → cold-start vs established brands.
- Solo founder + no live payments → delivery-capacity risk.
- Human mock services give warmth and referral networks we lack.

## Benchmark execution plan (blocked on accounts/authorization)

1. Pick 10 identical answers (from rehearsal fixtures — no real user data).
2. Score with: (a) MockMate rehearsal engine, (b) unmodified Claude with a
   generic "grade this" prompt, (c) one competitor product with a paid trial.
3. Measure: inter-rater agreement, grounding (quote validity %), latency,
   cost per score (explicit pricing JSON — never assume free).
4. Record results here with dates and exact commands. Do not publish results
   without reproduction artifacts.

## Sources

- YC dates/deal: ycombinator.com/apply + ycombinator.com/blog/2027-app-and-demoday-dates (Dec 2026)
- Pricing snapshots: linked above, checked 2026-12-18; prices change — re-verify quarterly.
