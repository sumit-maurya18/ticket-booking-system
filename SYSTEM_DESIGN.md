# System Design Write-up

## Seat map data model

`show_seats` is the single source of truth for live availability: one row
per physical seat *per show* (materialized from the venue's reusable
`venue_seats` layout when a show is created). Each row carries `status`
(`available`/`held`/`booked`), `held_by`, `hold_token`, `hold_expires_at`,
and a `version` counter. Keeping this per-show rather than per-venue means
two different screenings of the same movie in the same auditorium have
fully independent seat states — booking seat A1 for the 7pm show has no
effect on the 9pm show's A1. The frontend renders this as a row/column grid
grouped by `row_label`, colored by category, and receives incremental
updates over Socket.io so every connected browser reflects reality without
polling.

## Seat hold TTL mechanism

Holding seats is a three-layer system, not a single timer:

1. **Placement** — `POST /shows/:id/hold` sets `status='held'`, a fresh
   UUID `hold_token`, and `hold_expires_at = now() + ttl` (per-show
   configurable, default 600s). The token is returned to the client and
   must be presented again to confirm the booking, which prevents a stale
   browser tab from confirming a hold it no longer legitimately owns.
2. **Lazy expiry** — every subsequent read of a held seat (during a new
   hold attempt or at booking confirmation) compares `hold_expires_at` to
   `now()` *inside the same locked transaction* that would act on it. An
   expired hold is treated as immediately available, so correctness never
   depends on the sweeper's timing.
3. **Active sweep** — a `node-cron` job runs every 10s (`HOLD_EXPIRY_CRON`)
   and bulk-releases any seat past its `hold_expires_at`, broadcasting the
   change over Socket.io so idle viewers' seat maps update even though they
   never attempted an action on those seats. This is what makes "checkout
   abandonment" self-healing without relying on the abandoning client to do
   anything.

The frontend adds a fourth, purely UX-level layer: a `useEffect` cleanup
that calls `/release` if the user navigates away mid-checkout, freeing the
seat well before the TTL would otherwise expire it — a courtesy, not a
correctness requirement.

## Concurrency protection

The core guarantee — two customers can never simultaneously hold or book
the same seat — comes from PostgreSQL row-level locking, not application-
level mutexes or optimistic retries. Every seat mutation (hold, release,
confirm-as-booked) opens a transaction that begins with:

```sql
SELECT * FROM show_seats WHERE id = ANY($ids) FOR UPDATE
```

If transaction B tries to lock a seat transaction A already holds a lock
on, B's `SELECT ... FOR UPDATE` blocks until A commits or rolls back. When B
unblocks, it re-reads the *now-committed* row state, sees `status='held'`
with an unexpired TTL owned by someone else, and rejects the request. There
is no gap between "check availability" and "act on it" where both
transactions can see `available` — the lock closes that window entirely,
which is what makes this correct under real concurrent load rather than
merely "usually fine." A `version` column is bumped on every state change
as defense-in-depth for any code path that might read seat state outside a
locked transaction in the future.

Booking confirmation re-validates three things under the same lock: the
seat is still `held`, held by the requesting user, and the `hold_token`
matches — so a hold that expired between page-load and click-confirm is
caught atomically rather than allowing a stale confirm to slip through.

## Waitlist auto-assignment and time-limited offers

Waitlist entries are queued per `(show_id, category_id)` using a
`BIGSERIAL position_order`, giving stable FIFO ordering independent of row
deletions. When a booking is cancelled, each freed seat calls
`assignNextInQueue`, which:

1. Locks the freed seat row (`FOR UPDATE`) to confirm it's still available.
2. Picks the oldest `waiting` entry for that category using
   `FOR UPDATE SKIP LOCKED` — critical when multiple seats in the same
   category are freed concurrently (e.g., a batch cancellation): each
   assignment grabs a *different* waiting customer instead of blocking
   behind one another or double-assigning the same person to two seats.
3. Places the seat on hold under a new `offer_token`, sets
   `offer_expires_at = now() + WAITLIST_OFFER_TTL_SECONDS` (default 15
   min), flips the waitlist entry to `offered`, and emails a link to
   `/waitlist/offer/:token`.

Completing the offer reuses the exact booking-confirmation code path — the
`offer_token` doubles as the seat's `hold_token`, so no special-cased
"waitlist booking" logic exists; it's the same atomic hold-validation
transaction as a normal checkout.

If the customer doesn't act in time, the same cron pattern used for
checkout holds handles it: `WAITLIST_EXPIRY_CRON` (every 15s) finds
`offered` entries past their `offer_expires_at`, marks them `expired`,
releases the seat, and **recursively calls `assignNextInQueue` again** —
cascading the offer down the queue automatically until someone accepts or
the queue is exhausted, with zero manual intervention required.
