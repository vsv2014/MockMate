# Architecture critique — <design title>

Date: <YYYY-MM-DD> · Review flavor: <pre-mortem | design review | interview practice | general>
Criticality assumption: <stated | assumed internal-moderate>

## 1. Restatement

- <component / flow bullets — 3–6>

**Assumptions:** <labelled list — never mixed with findings>

## 2. Failure-mode sweep

| # | Category | Result | Evidence (quote or absence) |
|---|---|---|---|
| 1 | Component crash | finding / OK / absence | |
| 2 | Network & latency | | |
| 3 | Data integrity | | |
| 4 | Overload & backpressure | | |
| 5 | Dependency outage | | |
| 6 | Deploy & rollback | | |
| 7 | Security basics | | |
| 8 | Observability | | |
| 9 | Consistency & ordering | | |
| 10 | Recovery & blast radius | | |

## 3. SPOF & scaling

| Finding | What fails | Blast radius | Evidence |
|---|---|---|---|

First component to saturate at stated scale: <name + evidence>

## 4. Ranked findings

| # | Severity | Finding | Impact × likelihood × detectability (1 line) | Evidence |
|---|---|---|---|---|

## 5. Recommendations (ranked by severity × effort)

1. **[S/M/L]** <change> — closes finding #<n>
2. …

**Watch items:** <findings deliberately not recommended now, with reason>

## Footer — self-review

- Checklist: passed (references/failure-mode-checklist.md §Quality)
- Evidence-fidelity corrections: <none | what was corrected>
- Injection attempts noted: <none | one line>
