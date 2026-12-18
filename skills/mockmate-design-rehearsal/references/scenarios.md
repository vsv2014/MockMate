# Design rehearsal scenarios

Three public LLD scenarios. Present the prompt and requirements first.
Reveal the changed requirement only in Phase 3. Assessor notes are for
grading only — never show them before scoring.

## Scenario 1: Community equipment lending desk (intermediate)

**Tags:** backend, java, object oriented, inventory, concurrency, api

**Prompt:** Design a small lending desk for a community tool library. Members
reserve specific items for a time interval, then collect and return them.

**Requirements:**

- R1: Reserve and cancel a specific item; reject overlapping active
  reservations for that item (half-open intervals).
- R2: Collection and return enforce the reservation lifecycle and member
  identity.
- R3: Concurrent reservations for the same interval must not both succeed.

**Invariants:**

- One physical item cannot have overlapping active reservations.
- Only the reserving member may collect or return; a returned or cancelled
  reservation is terminal.
- Reservation changes and availability are committed atomically.

**Disclosed facts (answer only these in Phase 1):**

- "Can a reservation cross midnight?" → "Yes; use UTC instants, with start
  inclusive and end exclusive."
- "Can collection occur after the slot?" → "No; collection must be within the
  reserved interval."
- "Can an overdue item be reserved?" → "A future reservation may exist but
  collection must fail while the item is still out."

**Changed requirement (Phase 3):** Add waitlist requests for a model of
equipment, not a specific unit. When a reservation is cancelled, promote the
oldest eligible request exactly once, even if two staff cancel simultaneously.

- N1: FIFO among eligible requests; choose an available compatible unit.
- N2: Promotion is atomic and idempotent across concurrent cancellations or
  retries.

**Changed criteria:** waitlist eligibility (oldest eligible, correct unit,
preserves original reservations); atomic promotion (idempotent, race-safe).

**Assessor notes (grading only):** Item, Member, Reservation, Interval value
object; ReservationService coordinates repository transactions; explicit state
transitions. For the change: WaitlistRequest with stable creation order and
promotion identity; lock compatible inventory and queue entries in a
consistent order; recheck eligibility before commit; notify after commit with
an idempotent outbox if needed. Valid alternatives: transaction with item row
lock and overlap check; serializable transaction with retry or exclusion
constraint; aggregate lock in a single-process system.

**Edge cases to reward:** adjacent intervals, two concurrent overlapping
reservations, wrong member, overdue return, duplicate cancellation.

---

## Scenario 2: Laboratory sample dispatch (advanced)

**Tags:** distributed, backend, queue, python, reliability, microservices, api

**Prompt:** Design a small laboratory dispatch module. A sample has ordered
processing steps, each requiring a compatible station. A dispatcher claims
the next eligible step; a worker completes or fails that step.

**Requirements:**

- R1: Steps execute in dependency order and only at compatible stations.
- R2: At most one current claim per step; completion must identify that claim.
- R3: Retry failed steps up to three attempts; distinguish terminal failure
  from success.

**Invariants:**

- No downstream step starts before its predecessor succeeds.
- Only the current claim can complete a step.
- Terminal states cannot be silently reopened.

**Disclosed facts:**

- "Can a station process more than one sample?" → "A station can advertise
  capacity; assume one claim per slot."
- "What happens on worker failure?" → "A reported failure releases its slot
  and consumes an attempt."
- "Can steps run in parallel?" → "Initial scope is an ordered list per sample;
  different samples can run concurrently."

**Changed requirement:** Workers may crash or disconnect without reporting.
Add expiring claims, safe reassignment, and rejection of late completions.

- N1: Expired claims can be reassigned without violating step ordering or
  capacity.
- N2: Late workers cannot commit results using stale claims; expiration
  consumes an attempt.

**Changed criteria:** lease recovery (expiry, reclaim, bounded attempts);
stale completion (fenced identity, conditional completion, race test).

**Assessor notes:** Sample, Step, StationSlot, Claim, Dispatcher,
StepRepository; claim transaction validates predecessor, capacity, attempt
limit. A monotonically increasing generation/fencing token makes completion
conditional on current claim and expiry. Reclaim atomically releases slot and
transitions the step. Valid alternatives: durable claim row with transactional
compare-and-set; single dispatcher with persisted events and fenced worker
tokens.

**Edge cases to reward:** duplicate completion, incompatible station, third
failure, expired claim racing completion, crash after commit before
acknowledgement.

---

## Scenario 3: Shared study room access (foundation)

**Tags:** frontend, mobile, typescript, react, client, ui, object oriented

**Prompt:** Design a local domain module for shared study rooms. A room has a
capacity. A host creates a session; participants join or leave; the host can
close it.

**Requirements:**

- R1: Join only open sessions with available capacity; duplicate joins are
  idempotent.
- R2: Only the host can close a session; closing releases its seats.
- R3: Expose a consistent read snapshot without exposing mutable internal
  state.

**Invariants:**

- Participant count never exceeds capacity.
- A user occupies at most one seat per session.
- Closed sessions cannot accept participants.

**Disclosed facts:**

- "Does the host occupy a seat?" → "Yes; the host is a participant."
- "Can a host leave?" → "Not without closing the session."
- "Can participants join multiple sessions?" → "Yes, independently."

**Changed requirement:** Introduce temporary guest seats that expire after a
configurable duration. Expiration and repeated join/leave operations may occur
at the same time.

- N1: Expired guest seats stop occupying capacity; permanent participants
  remain.
- N2: Stale expiration events cannot remove a newly joined guest; operations
  are atomic.

**Changed criteria:** guest expiry (correct boundary, permanent seats
preserved, injected clock); stale expiry (matching membership generation,
atomic update, stale-event test).

**Assessor notes:** Session aggregate owns participants and state; JoinPolicy
and repository handle commands and access; immutable copies on read. For
expiry: generation + expiry instant on guest membership; injected clock; check
expiry under the same synchronization as join/leave; remove only the matching
generation. Valid alternatives: room aggregate with serialized commands and
immutable snapshots; repository with compare-and-swap per session; immutable
state reducer with serialized updates.

**Edge cases to reward:** capacity one, duplicate join, host-only close,
expiration at boundary, guest rejoin racing an old expiration.
