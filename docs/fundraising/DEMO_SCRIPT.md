# Working product demo — script & verification

**Purpose:** a demo that actually runs, on a clean machine, in under 5
minutes. Three tiers below; run Tier 1 anywhere, Tier 2 with a desktop
checkout, Tier 3 only with a signed/verified build.

## Tier 1 — Zero-install skill demo (works today, needs Node ≥18)

```bash
npx skills add vsv2014/MockMate --skill mockmate-design-rehearsal   # after push
# or from a checkout:
npx skills add /path/to/MockMate/skills/mockmate-design-rehearsal -a claude-code -y
```

Then in the agent: **"Run a low-level design rehearsal. Intermediate."**

### Demo beats (≈3 min)

1. **Setup** — skill picks a scenario (e.g. equipment lending desk), shows
   requirements. (0:30)
2. **Clarify honesty** — ask a question outside disclosed facts; the skill
   says "not disclosed — state an assumption." This beat sells trust. (0:30)
3. **Weak answer** — paste the weak answer from
   skills/mockmate-design-rehearsal/references/examples.md; watch keywords
   score low (no keyword inference). (0:45)
4. **Changed requirement** — requirement twist arrives; revise. (0:45)
5. **Scorecard** — evidence quotes come back verbatim; critical-violation cap
   visible; "next exercise" closes the loop. (0:45)

### Verification before any live demo

- [ ] `npm run skill:validate` green
- [ ] `npx skills add <source> --list` shows the skill
- [ ] One full rehearsal completed in the exact agent being demoed
- [ ] Offline fallback ready: recorded terminal walkthrough (scripted paste)

## Tier 2 — Desktop demo (source checkout)

```bash
git clone https://github.com/vsv2014/MockMate && cd MockMate
npm ci && npm --prefix backend ci
npm run electron:dev        # Node 24.x required
```

Beats: Interview Kit → Solo practice with feedback → Design Rehearsal UI →
History. State aloud: "published preview is the unsigned Windows build;
this is source." (docs/evidence/VALIDATION_STATUS.md governs claims.)

## Tier 3 — Published installer demo

Only from the verified v1.7.0 asset with checksum (README links). Never demo
unsigned builds as production; state BYOK + manual updates + SmartScreen.

## Honest-limitation script (say it before questions do)

- "Production readiness is not certified; here's exactly what's verified"
  (capability inventory).
- "Live assistance exists and requires organizer authorization — we don't
  sell invisibility."
- "Zero revenue / installs so far; here's what we're measuring this week."

## Recording assets checklist (for video versions)

- [ ] Captions file (pattern: public/media/mockmate-video-captions.vtt)
- [ ] No real customer data on screen; fixtures only
- [ ] Transcript published alongside (pattern: mockmate-video-transcript.txt)
