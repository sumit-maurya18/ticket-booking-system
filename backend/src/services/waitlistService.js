const { v4: uuidv4 } = require('uuid');
const { pool, withTransaction } = require('../config/db');
const socketService = require('./socketService');
const emailService = require('./emailService');

const OFFER_TTL_SECONDS = Number(process.env.WAITLIST_OFFER_TTL_SECONDS || 900);

/**
 * ---------------------------------------------------------------------
 * WAITLIST FLOW
 * ---------------------------------------------------------------------
 * 1. When a show+category has no available seats, a customer joins the
 *    waitlist for that (show_id, category_id) via `joinWaitlist`. Entries
 *    are ordered FIFO using a monotonically increasing `position_order`
 *    (BIGSERIAL), so ordering is stable even if earlier rows are deleted.
 *
 * 2. When a booking is cancelled (or a hold naturally frees a seat back
 *    to 'available' in that category), `assignNextInQueue` is invoked.
 *    It locks the oldest 'waiting' entry for that category
 *    (SELECT ... FOR UPDATE SKIP LOCKED) so concurrent cancellations
 *    across different seats can each grab a distinct waitlist entry
 *    without blocking each other or double-assigning the same person.
 *
 * 3. The matched seat is placed on hold (status='held') under a fresh
 *    hold_token, `offer_expires_at` = now + WAITLIST_OFFER_TTL_SECONDS,
 *    and the waitlist entry flips to 'offered'. An email goes out with a
 *    link containing the offer token.
 *
 * 4. If the customer completes checkout in time (see bookingController),
 *    the waitlist entry becomes 'fulfilled'. If the offer TTL elapses
 *    first, the cron sweep (`expireStaleOffers`) releases the seat and
 *    recurses into `assignNextInQueue`, cascading the offer to the next
 *    person in line.
 * ---------------------------------------------------------------------
 */

async function joinWaitlist({ showId, categoryId, userId, quantity = 1 }) {
  const { rows } = await pool.query(
    `INSERT INTO waitlist_entries (show_id, category_id, customer_id, quantity)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (show_id, category_id, customer_id)
     DO UPDATE SET status = 'waiting', quantity = EXCLUDED.quantity, offered_seat_id = NULL,
                   offer_token = NULL, offer_expires_at = NULL
     RETURNING *`,
    [showId, categoryId, userId, quantity]
  );
  return rows[0];
}

async function getQueuePosition({ showId, categoryId, userId }) {
  const { rows } = await pool.query(
    `SELECT position_order FROM waitlist_entries
      WHERE show_id = $1 AND category_id = $2 AND customer_id = $3 AND status = 'waiting'`,
    [showId, categoryId, userId]
  );
  if (rows.length === 0) return null;
  const { rows: aheadRows } = await pool.query(
    `SELECT count(*)::int AS ahead FROM waitlist_entries
      WHERE show_id = $1 AND category_id = $2 AND status = 'waiting'
        AND position_order < $3`,
    [showId, categoryId, rows[0].position_order]
  );
  return aheadRows[0].ahead + 1;
}

/**
 * Attempts to offer a specific freed seat to the next queued customer for
 * that show+category. Safe to call repeatedly / concurrently.
 */
async function assignNextInQueue({ showId, categoryId, freedShowSeatId }) {
  return withTransaction(async (client) => {
    // Lock the freed seat row itself so nobody else can grab it mid-assignment.
    const { rows: seatRows } = await client.query(
      `SELECT * FROM show_seats WHERE id = $1 FOR UPDATE`,
      [freedShowSeatId]
    );
    const seat = seatRows[0];
    if (!seat || seat.status !== 'available') return null; // already taken elsewhere

    // SKIP LOCKED lets concurrent cancellations each pick a different
    // waiting entry instead of queueing behind one another.
    const { rows: entries } = await client.query(
      `SELECT * FROM waitlist_entries
        WHERE show_id = $1 AND category_id = $2 AND status = 'waiting'
        ORDER BY position_order ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`,
      [showId, categoryId]
    );
    const entry = entries[0];
    if (!entry) return null; // nobody waiting

    const offerToken = uuidv4();
    const expiresAt = new Date(Date.now() + OFFER_TTL_SECONDS * 1000);

    await client.query(
      `UPDATE show_seats
         SET status = 'held', held_by = $1, hold_token = $2, hold_expires_at = $3, version = version + 1
       WHERE id = $4`,
      [entry.customer_id, offerToken, expiresAt, seat.id]
    );

    await client.query(
      `UPDATE waitlist_entries
         SET status = 'offered', offered_seat_id = $1, offer_token = $2, offer_expires_at = $3
       WHERE id = $4`,
      [seat.id, offerToken, expiresAt, entry.id]
    );

    return { entry, seatId: seat.id, offerToken, expiresAt };
  }).then(async (result) => {
    if (!result) return null;

    socketService.broadcastSeatUpdate(showId, [{ id: result.seatId, status: 'held' }]);
    socketService.broadcastWaitlistUpdate(showId, { categoryId, event: 'offer-made' });

    // Fire the notification email outside the DB transaction.
    const { rows: ctx } = await pool.query(
      `SELECT u.name, u.email, e.title AS event_title, s.show_date, s.show_time,
              vc.name AS category_name, s.event_id
         FROM waitlist_entries w
         JOIN users u ON u.id = w.customer_id
         JOIN shows s ON s.id = w.show_id
         JOIN events e ON e.id = s.event_id
         JOIN venue_seat_categories vc ON vc.id = w.category_id
        WHERE w.id = $1`,
      [result.entry.id]
    );
    const c = ctx[0];
    const offerLink = `${process.env.APP_BASE_URL}/waitlist/offer/${result.offerToken}`;
    await emailService.sendWaitlistOffer({
      to: c.email,
      name: c.name,
      event: { title: c.event_title },
      show: { show_date: c.show_date, show_time: c.show_time },
      category: c.category_name,
      offerLink,
      ttlMinutes: Math.round(OFFER_TTL_SECONDS / 60),
    });

    return result;
  });
}

async function getOfferByToken(offerToken) {
  const { rows } = await pool.query(
    `SELECT w.*, ss.venue_seat_id, s.hold_ttl_seconds
       FROM waitlist_entries w
       JOIN show_seats ss ON ss.id = w.offered_seat_id
       JOIN shows s ON s.id = w.show_id
      WHERE w.offer_token = $1`,
    [offerToken]
  );
  return rows[0] || null;
}

async function markFulfilled(waitlistEntryId, client) {
  const db = client || pool;
  await db.query(`UPDATE waitlist_entries SET status = 'fulfilled' WHERE id = $1`, [waitlistEntryId]);
}

/** Cron-driven sweep: expires offers whose TTL passed, releases the seat, cascades to next in line. */
async function expireStaleOffers() {
  const { rows: expired } = await pool.query(
    `SELECT w.id AS waitlist_id, w.show_id, w.category_id, w.offered_seat_id
       FROM waitlist_entries w
       JOIN show_seats ss ON ss.id = w.offered_seat_id
      WHERE w.status = 'offered' AND w.offer_expires_at < now()`
  );

  for (const row of expired) {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE show_seats
           SET status = 'available', held_by = NULL, hold_token = NULL, hold_expires_at = NULL, version = version + 1
         WHERE id = $1 AND status = 'held'`,
        [row.offered_seat_id]
      );
      await client.query(`UPDATE waitlist_entries SET status = 'expired' WHERE id = $1`, [row.waitlist_id]);
    });

    socketService.broadcastSeatUpdate(row.show_id, [{ id: row.offered_seat_id, status: 'available' }]);

    // Cascade: offer the now-freed seat to the next person in line.
    await assignNextInQueue({
      showId: row.show_id,
      categoryId: row.category_id,
      freedShowSeatId: row.offered_seat_id,
    });
  }

  return expired.length;
}

module.exports = {
  joinWaitlist,
  getQueuePosition,
  assignNextInQueue,
  getOfferByToken,
  markFulfilled,
  expireStaleOffers,
};
