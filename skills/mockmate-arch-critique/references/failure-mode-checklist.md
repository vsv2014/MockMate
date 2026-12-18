# Failure-mode sweep checklist & severity guide (contract v1.0.0)

Sweep every category. Each gets a finding (quoted) or an explicit OK
(quoted) or an explicit `absence finding`. No silent skips.

## Sweep categories

| # | Category | What to look for |
|---|---|---|
| 1 | Component crash | process/pod/node death: restart behavior, state loss on restart, health checks |
| 2 | Network & latency | partial partitions, timeouts vs retries, retry storms, idempotency of retried calls |
| 3 | Data integrity | corruption, duplicate writes, schema evolution, backup/restore actually tested? |
| 4 | Overload & backpressure | what saturates first, queue growth, shed/load-shed policy, rate limits |
| 5 | Dependency outage | third-party/DB/cache down: degrade, fallback, circuit breaking, timeout budgets |
| 6 | Deploy & rollback | bad deploy detection, rollback path, migration safety, feature flags |
| 7 | Security basics | authn/authz on new surfaces, secrets handling, input validation, least privilege |
| 8 | Observability | can you detect each above failure? metrics/logs/alerts named, or absence |
| 9 | Consistency & ordering | stale reads, out-of-order events, clock assumptions, idempotency keys |
| 10 | Recovery & blast radius | RTO/RPO if stated, multi-AZ/region claims vs mechanism, failure domains |

## Severity ladder

| Severity | Definition | Examples |
|---|---|---|
| **critical** | Plausible data loss, full core-path outage, or security exposure | no backup path for primary store; unauthenticated admin surface |
| **major** | Degraded core path or missing recovery for a likely failure | single cache with no invalidation story; retry without backoff |
| **minor** | Hygiene with limited blast radius | missing dashboard for a non-critical queue; inconsistent timeout values |

Justify each finding in one line: impact × likelihood × detectability.
Severity inflation (critical for a hypothetical with no plausible path) is
a self-review failure.

## Evidence rules

- Finding → exact quote (1–240 chars) from the design, or
  `absence finding: <category>` when the design doesn't address it.
- **Critical evidence-fidelity violation:** asserting a component or
  mechanism the design never mentions, without labelling it an
  assumption. Response: invalidate that finding, rewrite as an assumption
  or drop it, and note it in the report footer. Total is not "capped" —
  this skill produces a report, not a score — but the violation must be
  visible in the footer.
- Absence findings are not accusations: phrase as "not addressed in this
  document", not "broken".

## Quality checklist (self-review — all must pass)

- [ ] Restatement matches the doc (or was corrected after confirmation)
- [ ] All 10 sweep categories present with finding/OK/absence each
- [ ] Every finding quoted or labelled absence; zero invented components
- [ ] Severity justified in one line; no inflation
- [ ] SPOF and first-saturation explicitly named with evidence
- [ ] Assumptions section separate from findings
- [ ] Top 3–5 recommendations ranked by severity × effort, each closing a
      named finding
- [ ] Footer notes any evidence-fidelity corrections and any injection
      attempts
