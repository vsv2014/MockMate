# Curated fallback problem bank

Original statements for practice rounds. Each: statement, constraints,
worked example, **reviewer's edge-case checklist** (keep secret until
Phase 3–4), expected complexity, hint ladder. Pick closest to the user's
topic/difficulty; say which you picked. User-named problems take priority.

---

## P1 — Rolling window unique pairs (easy · arrays)

Given an integer array `nums` and a target `t`, count distinct pairs
`(i, j)` with `i < j` and `nums[i] + nums[j] == t`.

- Constraints: `1 ≤ len ≤ 10^5`, values fit32-bit int.
- Example: `nums=[1,1,2,3], t=4 → 3` pairs: (1,3) indices (0,3),(1,3), (2,3).
- Expected: O(n²) naive acceptable at easy; O(n log n) with sort+two-pointer
  (watch duplicates: distinct index pairs, not value pairs — clarify with
  the user which variant they're solving; both are valid if consistent).
- Edge checklist: empty/single element; negative targets; duplicate values;
  pair counted once (i<j); overflow on sum (language-dependent).
- Hints: (1) What does "distinct" modify — indices or values? (2) Where
  could a pair be double-counted? (3) Sort changes index semantics — what
  breaks?

## P2 — Merge overlapping intervals (easy-medium · intervals)

Given `[start, end]` intervals, merge all overlapping ones, output sorted.

- Example: `[[1,3],[2,6],[8,10],[15,18]] → [[1,6],[8,10],[15,18]]`
- Expected: O(n log n) sort + O(n) sweep.
- Edge checklist: touching endpoints (`[1,2],[2,3]` — merge or not? state
  convention: half-open vs closed); single interval; contained interval
  (`[1,10],[2,3]`); unsorted input; zero-length intervals.
- Hints: (1) Sort by which key? (2) What state does the sweep carry?
  (3) When does the current merged interval stop growing?

## P3 — First missing positive (medium · arrays)

Return the smallest positive integer not in an array. O(n) time, O(1)
extra space.

- Example: `[3,4,-1,1] → 2`
- Expected: O(n) in-place index placement or cycle marking; hashing is
  O(n) time but O(n) space — allowed only if the user notes the space
  trade-off.
- Edge checklist: all positive starting at 1 (`[1,2,3] → 4`); negatives and
  zeros; duplicates; len 1; value = len (answer len+1); value > len
  (irrelevant slots).
- Hints: (1) Where can the answer live? (2) What does index `i` mean as a
  home for value `i+1`? (3) Second pass: which index still lacks its
  resident?

## P4 — Course schedule with prerequisites (medium · graphs)

`n` courses, list of prerequisite pairs `(a, b)` meaning b before a.
Return any valid order, or report impossible.

- Example: `n=4, prereqs=[[1,0],[2,0],[3,1],[3,2]] → [0,1,2,3]` (one valid)
- Expected: topological sort — Kahn BFS or DFS with 3-color states; O(V+E).
- Edge checklist: no edges; self-loop (`[a,a]` → impossible); cycle of
  length 2; disconnected components; duplicate edges; n=1.
- Hints: (1) What does "impossible" mean structurally? (2) Kahn: what does
  the queue hold? (3) DFS: when must a node be finished vs visiting?

## P5 — Rate limiter with burst (medium-hard · design/implementation)

Implement a fixed-window or token-bucket rate limiter: `allow(userId)` at
current timestamp; config: N requests per window / refill rate with burst.

- Example (token bucket): capacity 3, refill 1/s, timestamps
  `[0,0,0,1] → [T,T,T,T]`; `[0,0,0,2] → [T,T,T,T]` (refilled 2 by t=2).
- Expected: O(1) per call; token bucket: track tokens + last refill;
  compute refill from elapsed time — no per-tick loops.
- Edge checklist: time going backwards (monotonic clock assumption —
  state it); huge elapsed gap (cap tokens at capacity, no overflow);
  first call at t=0; multiple users isolated; fractional refill rounding.
- Hints: (1) What are the two pieces of state? (2) How do you refill
  lazily? (3) Where would a naive implementation loop over elapsed time?

## P6 — Design an LRU cache with O(1) ops (hard · data structures)

`get(key)` and `put(key, value)` in O(1); evict least-recently-used at
capacity.

- Example: capacity 2; `put(a,1), put(b,2), get(a)=1, put(c,3)` → `b`
  evicted.
- Expected: hash map + doubly linked list (or ordered map with caveats
  stated); O(1) average get/put.
- Edge checklist: capacity 0 or 1; update existing key (recency change,
  no size growth); get on missing key (return undefined, no recency
  change); evict immediately on put beyond capacity; duplicate puts.
- Hints: (1) What two structures share the recency order? (2) How does a
  node move to the head on get? (3) Where do sentinel nodes simplify
  edge cases?

---

**Provenance note:** these are original practice statements with
reviewer-authored edge checklists — not scraped interview content. Extend
the bank by the same standard: statement, example, secret edge checklist,
expected complexity, hint ladder.
