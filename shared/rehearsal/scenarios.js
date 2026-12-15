// Public desktop scenario bank. Commercial skill instructions are distributed separately.
export const CONTRACT_VERSION = '1.0.0'
export const TRACKS = Object.freeze(['lld','hld','dsa','behavioral','project','ai-engineering'])
const criterion = (id, name, expectation) => ({ id, name, expectation })
export const CURRENT_RUBRIC_VERSION = '1.1.0'
const scenario = s => ({...s,track:'lld',version:'1.0.0',rubricVersion:'1.0.0'})
const anchored = (criteria, definitions) => criteria.map(c=>{
  const d=definitions[c.id]
  if(!d)throw new Error('Missing criterion anchors: '+c.id)
  const [partial,adequate,strong,complete,criticalRule]=d
  return {...c,anchors:{
    0:'Absent or materially incorrect: '+c.expectation,
    1:'Names the concern but gives no workable mechanism: '+partial,
    2:partial,3:adequate,4:strong,5:complete
  },...(criticalRule?{criticalRule}:{})}
})
const ANCHORS = {
  'equipment-loans': {
    correctness:['Models intervals or transitions, not both.','Rejects overlaps and basic illegal transitions.','Also enforces member identity and terminal states.','Defines half-open interval boundaries, member/collection checks and terminal transitions with an explicit policy.','Explicitly permits overlapping active reservations or unauthorized collection/return.'],
    design:['Lists item and reservation without responsibilities.','Separates item, member, interval and reservation service.','Defines clear command and repository interfaces.','Domain responsibilities, transaction boundary and policy interfaces are coherent and justified.'],
    ownership:['Tracks availability separately without synchronization.','Identifies reservation state and availability authority.','Explains how both stay consistent in a transaction.','Defines authoritative state, derived availability and immutable/consistent reads.'],
    extension:['Mentions interfaces without a reason.','Separates interval or availability policy.','Can add another eligibility policy without altering lifecycle invariants.','Shows a concrete extension seam and explains why no extra abstraction is needed.'],
    concurrency:['Checks availability but does not serialize check/write.','Identifies a lock or transaction around overlap checks.','Specifies isolation or exclusion enforcement and retry behavior.','Explains atomic overlap prevention for concurrent requests including lock scope/order and retry.','Explicitly allows a check-then-insert race or relies on an unsynchronized availability flag.'],
    failure:['Names cancellation or overdue return.','Rejects invalid transitions and overdue collection.','Explains rollback/retry and duplicate commands.','Preserves state under invalid identity, overdue return, duplicate requests and transaction failure.'],
    testing:['One happy-path or generic test.','Tests adjacency and invalid lifecycle actions.','Adds wrong-member, overdue and overlap races.','Tests concurrent conflicts deterministically plus boundaries, state transitions and rollback.'],
    tradeoffs:['Names a lock or database without reasoning.','Explains a cost of locking or constraints.','Compares transactional and single-process designs.','Justifies consistency, contention, failure and deployment assumptions against alternatives.'],
    fifo:['Mentions a queue without eligibility.','Orders requests and picks a compatible unit.','Defines stable ordering and rechecks availability.','Preserves existing reservations and demonstrates oldest eligible promotion with tie and skip rules.','Explicitly promotes a newer eligible request ahead of an older one without justification.'],
    promotion:['Triggers promotion on cancellation without idempotency.','Uses a transaction or idempotency key.','Combines atomic cancellation, claim and unique promotion identity.','Handles simultaneous cancellation, retry and crash without duplicate promotion.','Explicitly creates multiple promotions for the same request or commits promotion outside the required atomic boundary.']
  },
  'lab-sample-dispatch': {
    correctness:['Models steps but omits ordering or retry limits.','Enforces dependency order, station compatibility and retry bounds.','Also distinguishes terminal failure and current claim identity.','Specifies all state transitions and maintains ordering/compatibility/capacity under failure.','Explicitly permits downstream work before predecessor success, incompatible stations, or unlimited retries.'],
    design:['Lists objects without clear operations.','Separates sample, step, station slot and dispatcher.','Defines repositories and worker-facing commands.','Shows cohesive domain APIs and durable coordination with justified responsibilities.'],
    ownership:['Tracks step and slot in independent mutable structures.','Identifies authoritative claim and step state.','Commits claim and slot occupancy together.','Defines lifecycle ownership, atomic transitions and consistent read/command semantics.'],
    extension:['Mentions extensibility generically.','Separates station compatibility or step policy.','Supports new step types without changing lifecycle rules.','Shows explicit compatibility/retry extension seams and avoids speculative abstractions.'],
    concurrency:['Checks eligibility then claims with no atomicity.','Uses a lock or transaction around claims.','Enforces single current claim and capacity accounting atomically.','Explains concurrent claim/completion ordering, transactional checks and retry under contention.','Explicitly permits two current claims for a step or overbooks a station slot.'],
    failure:['Mentions failure without recovery.','Releases capacity and counts failed attempts.','Handles duplicate completions and terminal failures.','Specifies idempotent command behavior, transaction failure and acknowledgement-loss recovery.'],
    testing:['One happy path.','Tests dependency order and retry bounds.','Adds incompatibility, capacity and competing claims.','Uses deterministic races and verifies duplicate completion, failed commits and terminal states.'],
    tradeoffs:['Names persistence or a mutex.','Explains cost of durable coordination.','Compares serialized and multi-worker solutions.','Justifies durability, contention and operational complexity against alternatives.'],
    lease:['Mentions a timeout without reclaim rules.','Reclaims expired claims and releases capacity.','Counts expiration as an attempt and preserves order/capacity atomically.','Defines clock boundary, expiry/completion race and bounded retry/reclaim transaction.','Explicitly reclaims without counting attempts or allows two live claims.'],
    fence:['Checks worker ID only or ignores stale completion.','Uses an identity unique to the claim.','Checks current token and expiry atomically at commit.','Fences late completion, handles reassignment and external side effects, and tests the race.','Explicitly accepts completion from an expired or replaced claim.']
  },
  'study-room-access': {
    correctness:['Models participant membership but omits capacity or authorization.','Checks open/capacity, duplicate joins and host-only close.','Handles host membership and terminal close behavior.','Enforces all invariants including capacity-one, duplicate commands and host lifecycle.','Explicitly allows capacity overrun, non-host close or joins after closure.'],
    design:['Lists room and user without an API.','Defines session aggregate and join/leave/close commands.','Separates policy and immutable read API.','Explains cohesive domain responsibilities and a clear persistence boundary.'],
    ownership:['Returns or mutates shared participant collections.','Keeps membership inside one authoritative aggregate.','Returns immutable snapshots without leaking mutable state.','Defines command ownership and consistent reads even during concurrent changes.'],
    extension:['Mentions interfaces without an extension.','Separates join policy or membership behavior.','Shows how a new membership type fits without duplicating invariants.','Explains the chosen extension seam and a minimal alternative.'],
    concurrency:['Reads count then updates without synchronization.','Serializes commands or justifies strictly single-thread scope.','Protects capacity and duplicate joins in one atomic boundary.','Explains simultaneous join/leave/close and the limits of the synchronization model.','Explicitly permits a race that admits more participants than capacity.'],
    failure:['Names invalid actions without behavior.','Rejects closed/full/unauthorized commands.','Ensures failed commands do not mutate membership.','Defines idempotency and recovery for duplicate/invalid commands and state changes.'],
    testing:['One happy path.','Tests full room, duplicate join and host permissions.','Adds capacity-one, closed session and snapshot mutation tests.','Tests races deterministically and verifies failed commands leave state unchanged.'],
    tradeoffs:['Names a data structure only.','Explains local single-process assumptions.','Compares a reducer/aggregate lock to durable CAS.','Justifies complexity, memory, contention and migration boundaries.'],
    expiry:['Mentions a timer without seat accounting.','Removes expired guest seats but preserves permanent seats.','Defines exact expiry boundary and injected clock.','Keeps expiry and capacity atomic, handles delayed timers and tests the boundary.','Explicitly removes permanent seats or continues counting expired guests as occupied indefinitely.'],
    generation:['Removes membership by user ID only.','Gives temporary membership a unique generation.','Checks the matching generation and expiry atomically.','Tests guest rejoin against stale timers and explains concurrent leave/expiry behavior.','Explicitly allows an old timer to remove a newer membership.']
  }
}
const LEGACY_SCENARIOS = [
  scenario({ id:'equipment-loans', title:'Community equipment lending desk', difficulty:'intermediate', tags:['backend','java','object oriented','inventory','concurrency','api'],
    prompt:'Design the domain objects and operations for a community equipment lending desk. Members reserve a physical item for a time interval, collect it, and return it. Staff may cancel reservations before collection.',
    requirements:[{id:'R1',text:'Reserve and cancel a specific item; reject overlapping active reservations for that item (half-open intervals).'}, {id:'R2',text:'Collection and return enforce the reservation lifecycle and member identity.'},{id:'R3',text:'Concurrent reservations for the same interval must not both succeed.'}],
    invariants:['One physical item cannot have overlapping active reservations.','Only the reserving member may collect or return; a returned or cancelled reservation is terminal.','Reservation changes and availability are committed atomically.'],
    clarification:[{question:'Can a reservation cross midnight?',answer:'Yes; use UTC instants, with start inclusive and end exclusive.'},{question:'Can collection occur after the slot?',answer:'No; collection must be within the reserved interval.'},{question:'Can an overdue item be reserved?',answer:'A future reservation may exist but collection must fail while the item is still out.'}],
    change:{id:'C1',text:'Add waitlist requests for a model of equipment, not a specific unit. When a reservation is cancelled, promote the oldest eligible request exactly once, even if two staff cancel simultaneously.',requirements:[{id:'N1',text:'FIFO among eligible requests; choose an available compatible unit.'},{id:'N2',text:'Promotion is atomic and idempotent across concurrent cancellations or retries.'}]},
    alternatives:['Transaction with item row lock and overlap check','Serializable transaction with retry or exclusion constraint; an aggregate lock is valid in a single-process system.'],
    edgeCases:['Adjacent intervals','Two concurrent overlapping reservations','Wrong member or invalid state transition','Overdue return','Duplicate cancellation and promotion'],
    referenceDesign:'Item, Member, Reservation and Interval value object; ReservationService coordinates repository transactions; state transitions are explicit. For the change, WaitlistRequest has a stable creation order and promotion identity. Lock compatible inventory and eligible queue entries in a consistent order; recheck eligibility before commit. Publish notifications after commit with an idempotent outbox if needed.',
    rubric:[criterion('correctness','Correctness','Models overlap and legal transitions for R1/R2.'),criterion('design','Design quality','Separates domain entities, orchestration and persistence.'),criterion('ownership','State ownership','Defines authority for availability and reservation state.'),criterion('extension','Extensibility','Keeps availability and policy isolated without speculative abstraction.'),criterion('concurrency','Concurrency','Atomic overlap check and write; explains R3.'),criterion('failure','Failure handling','Invalid transitions, overdue items and transaction failures.'),criterion('testing','Testing','Boundary, identity and concurrent-race tests.'),criterion('tradeoffs','Trade-offs','Justifies locking/constraints and scope.')],
    changedRubric:[criterion('fifo','Waitlist eligibility','Oldest eligible request, correct unit selection, preserves original reservations.'),criterion('promotion','Atomic promotion','Idempotent promotion and race handling including failure/retry.')]
  }),
  scenario({id:'lab-sample-dispatch',title:'Laboratory sample dispatch',difficulty:'advanced',tags:['distributed','backend','queue','python','reliability','microservices','api'],
    prompt:'Design a small laboratory dispatch module. A sample has ordered processing steps, each requiring a compatible station. A dispatcher claims the next eligible step; a worker completes or fails that step.',
    requirements:[{id:'R1',text:'Steps execute in dependency order and only at compatible stations.'},{id:'R2',text:'At most one current claim per step; completion must identify that claim.'},{id:'R3',text:'Retry failed steps up to three attempts; distinguish terminal failure from success.'}],
    invariants:['No downstream step starts before its predecessor succeeds.','Only the current claim can complete a step.','Terminal states cannot be silently reopened.'],
    clarification:[{question:'Can a station process more than one sample?',answer:'A station can advertise capacity; assume one claim per slot.'},{question:'What happens on worker failure?',answer:'A reported failure releases its slot and consumes an attempt.'},{question:'Can steps run in parallel?',answer:'Initial scope is an ordered list per sample; different samples can run concurrently.'}],
    change:{id:'C1',text:'Workers may crash or disconnect without reporting. Add expiring claims, safe reassignment, and rejection of late completions.',requirements:[{id:'N1',text:'Expired claims can be reassigned without violating step ordering or capacity.'},{id:'N2',text:'Late workers cannot commit results using stale claims; expiration consumes an attempt.'}]},
    alternatives:['Durable claim row and transactional compare-and-set','Single dispatcher with persisted events and fenced worker tokens'],edgeCases:['Duplicate completion','Incompatible station','Third failure','Expired claim racing completion','Crash after commit before acknowledgement'],
    referenceDesign:'Sample, Step, StationSlot, Claim, Dispatcher, StepRepository; claim transaction validates predecessor, capacity and attempt limit. A monotonically increasing generation/fencing token makes completion conditional on current claim and expiry. Reclaim atomically releases slot and transitions the step. External side effects need their own idempotency/fencing.',
    rubric:[criterion('correctness','Correctness','Ordering, compatibility and retry bounds.'),criterion('design','Design quality','Clear dispatch, worker and domain interfaces.'),criterion('ownership','State ownership','Authoritative step and slot lifecycle.'),criterion('extension','Extensibility','Station policy/step types can evolve.'),criterion('concurrency','Concurrency','Atomic claim and capacity accounting.'),criterion('failure','Failure handling','Duplicate completion and terminal failure.'),criterion('testing','Testing','Order, capacity, concurrent claim and retry tests.'),criterion('tradeoffs','Trade-offs','Durability and coordination costs.')],changedRubric:[criterion('lease','Lease recovery','Expiry, reclaim and bounded attempts; preserves capacity/order.'),criterion('fence','Stale completion','Fenced identity and conditional completion; race test.')]
  }),
  scenario({id:'study-room-access',title:'Shared study room access',difficulty:'foundation',tags:['frontend','mobile','typescript','react','client','ui','object oriented'],
    prompt:'Design a local domain module for shared study rooms. A room has a capacity. A host creates a session; participants join or leave; the host can close it.',
    requirements:[{id:'R1',text:'Join only open sessions with available capacity; duplicate joins are idempotent.'},{id:'R2',text:'Only the host can close a session; closing releases its seats.'},{id:'R3',text:'Expose a consistent read snapshot without exposing mutable internal state.'}],
    invariants:['Participant count never exceeds capacity.','A user occupies at most one seat per session.','Closed sessions cannot accept participants.'],
    clarification:[{question:'Does the host occupy a seat?',answer:'Yes; the host is a participant.'},{question:'Can a host leave?',answer:'Not without closing the session.'},{question:'Can participants join multiple sessions?',answer:'Yes, independently.'}],
    change:{id:'C1',text:'Introduce temporary guest seats that expire after a configurable duration. Expiration and repeated join/leave operations may occur at the same time.',requirements:[{id:'N1',text:'Expired guest seats stop occupying capacity; permanent participants remain.'},{id:'N2',text:'Stale expiration events cannot remove a newly joined guest; operations are atomic.'}]},
    alternatives:['Room aggregate with serialized commands and immutable snapshots','Repository with compare-and-swap per session; immutable state reducer with serialized updates'],edgeCases:['Capacity one','Duplicate join','Host-only close','Expiration at boundary','Guest rejoin racing an old expiration'],referenceDesign:'Session aggregate owns participants and state; JoinPolicy and repository handle commands and access. Return immutable copies. For expiry, attach a generation and expiry instant to guest membership; inject a clock; check expiry under the same synchronization as join/leave and only remove the matching generation.',
    rubric:[criterion('correctness','Correctness','Capacity, duplicate joins and host permissions.'),criterion('design','Design quality','Clear domain API and bounded responsibility.'),criterion('ownership','State ownership','Immutable snapshot and one state authority.'),criterion('extension','Extensibility','Join policies can evolve.'),criterion('concurrency','Concurrency','Explains serialized state updates or justified single-thread assumptions.'),criterion('failure','Failure handling','Invalid actions leave state unchanged.'),criterion('testing','Testing','Capacity, duplicate join, permission and close tests.'),criterion('tradeoffs','Trade-offs','Explains local scope versus durable multi-process coordination.')],changedRubric:[criterion('expiry','Guest expiry','Correct boundary, permanent seats preserved, injected clock.'),criterion('generation','Stale expiry','Matching membership generation and atomic update; stale event test.')]
  })
]
export const SCENARIOS = LEGACY_SCENARIOS.map(s=>({...s,rubricVersion:CURRENT_RUBRIC_VERSION,
  rubric:anchored(s.rubric,ANCHORS[s.id]),changedRubric:anchored(s.changedRubric,ANCHORS[s.id])}))
export function getScenario(id, rubricVersion=CURRENT_RUBRIC_VERSION) {
  const bank=rubricVersion===CURRENT_RUBRIC_VERSION?SCENARIOS:rubricVersion==='1.0.0'?LEGACY_SCENARIOS:[]
  return bank.find(s=>s.id===id)
}
const difficultyRank={foundation:0,intermediate:1,advanced:2}
const normalized=v=>typeof v==='string'?v.toLowerCase().slice(0,40000):''
const includesTerm=(value,term)=>(' '+value.replace(/[^a-z0-9]+/g,' ')+' ').includes(' '+term+' ')
export function inferDifficulty(profile={}) {
  if(Object.hasOwn(difficultyRank,profile.difficulty))return profile.difficulty
  const role=normalized(profile.targetRole),jd=normalized(profile.jobDescription||profile.jobDescriptionText)
  const years=typeof profile.yearsExp==='number'?profile.yearsExp:Number.parseFloat(profile.yearsExp)
  if(/\b(senior|staff|principal|lead|architect)\b/.test(role)||Number.isFinite(years)&&years>=6)return 'advanced'
  if(/\b(intern|junior|graduate|entry.level|associate|fresher)\b/.test(role)||Number.isFinite(years)&&years<2)return 'foundation'
  if(/\b(senior|staff|principal|lead)\b/.test(jd.slice(0,400)))return 'advanced'
  if(/\b(intern|junior|graduate|entry.level)\b/.test(jd.slice(0,400)))return 'foundation'
  return null
}
export function selectScenario(profile = {}, remainingGaps = []) {
  const role=normalized(profile.targetRole),jd=normalized(profile.jobDescription||profile.jobDescriptionText)
  const resume=normalized(profile.resume||profile.resumeText),difficulty=inferDifficulty(profile)
  const gaps = new Set(remainingGaps.filter(Boolean).map(g=>g.id))
  return [...SCENARIOS].sort((a,b)=>rank(b)-rank(a)||a.id.localeCompare(b.id))[0]
  function rank(s) {
    const relevance=s.tags.reduce((n,t)=>n+(includesTerm(role,t)?5:0)+(includesTerm(jd,t)?3:0)+(includesTerm(resume,t)?1:0),0)
    const level=difficulty?6-5*Math.abs(difficultyRank[difficulty]-difficultyRank[s.difficulty]):0
    return relevance+level+s.changedRubric.reduce((n,r)=>n+(gaps.has(r.id)?2:0),0)
  }
}
