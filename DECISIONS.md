# DECISIONS.md

## Data & Sync Model

### Operation Log (Append-Only Event Log)
Every state mutation is recorded as an **Op** with a globally unique ID (UUID v4). Ops are immutable once created. The server is the source of truth for ordering.

### Lamport Clocks
We use Lamport timestamps (not wall-clock time) for causal ordering.
- Each client maintains a local Lamport counter
- On every op creation: localLamport = localLamport + 1
- On sync receive: localLamport = max(localLamport, serverLamport) + 1
- Server maintains its own Lamport clock, updated on every op acceptance

This means device clocks being out of sync (a real issue on mobile) does not affect correctness — only the logical ordering of ops matters.

## Why Two Devices Always End Up Identical

After sync, both devices call GET /api/state and receive the same server-computed state. The server is the canonical merger — it has seen all ops from all devices and applied them deterministically. Since both clients replace their local state with the server's response post-sync, they converge to the same value.

The convergence guarantee:
1. All ops are idempotent (duplicate op IDs are ignored)
2. All conflicts are resolved by deterministic rules (not random, not timestamp-based)
3. Both devices end up with the same server-assigned sequence of ops applied in the same order

## Conflict Resolution

### Same task updated on both devices (concurrent edits)
**Rule: Higher Lamport clock wins.**
If device A updates a task at lamport=5 and device B updates the same task at lamport=7, device B's update wins. This is "last logical write wins" — not last wall-clock write.

### Task edited on one device, deleted on the other
**Rule: Delete always wins.**
A deletion is an explicit, irreversible intent. We record a tombstone (deleted=true). The task disappears from progress calculations but remains in the DB for audit.

### Same op arriving twice during sync
**Rule: Deduplicate by op ID.**
The server checks `SELECT 1 FROM ops WHERE id = ?` before inserting. Duplicate ops are silently skipped. This handles retried syncs and the case where both devices submitted the same session.

## Idempotency

### Backend rewards
Two checks prevent double-counting:
1. `session.rewardGranted` flag set in a DB transaction before reward math. Any replay of SESSION_SUCCESS sees rewardGranted=true and returns early.
2. The streak/coin update is inside the same transaction, so partial failures don't leave inconsistent state.

### n8n notification
`session.notificationSent` flag is set before the HTTP call. Even if the same session is replayed from a second device's sync, the flag is already true and the webhook is not called again. The flag persists in the DB, so an app restart doesn't lose it.

## Tradeoff: Full State Refresh After Sync
After every sync, the client GETs the full state from the server (~5KB). This is simple and always correct, but not efficient for large datasets. The tradeoff was chosen deliberately: with 48 hours and a demo context, simplicity and correctness beat bandwidth efficiency. The optional extension "efficient sync — exchange only what changed" would replace this with a delta-only response using serverSeq cursors.

## Where It Could Still Break
- **Network split during reward transaction**: if the server crashes after setting rewardGranted=true but before updating coins/streak, the reward is lost. Fix: use a job queue (e.g. BullMQ) with at-least-once delivery.
- **Client clock skew > Lamport ordering**: unlikely but possible if a device with a very large local lamport counter syncs after being offline for a long time, potentially overriding newer server ops. Fix: use vector clocks per entity.
- **n8n webhook HTTP failure after notificationSent=true**: notification is silently dropped. Fix: implement retry with exponential backoff before setting the flag.
