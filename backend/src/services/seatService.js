const { v4: uuidv4 } = require('uuid');
const { pool, withTransaction } = require('../config/db');
const socketService = require('./socketService');

/**
 * ---------------------------------------------------------------------
 * CONCURRENCY STRATEGY
 * ---------------------------------------------------------------------
 * Every seat mutation (hold / release / confirm) runs inside a single
 * PostgreSQL transaction that starts with:
 *
 *     SELECT * FROM show_seats WHERE id = ANY($ids) FOR UPDATE
 *
 * `FOR UPDATE` takes a row-level exclusive lock on the targeted seat
 * rows. If two customers race to hold the same seat, the second
 * transaction's SELECT ... FOR UPDATE blocks until the first
 * transaction commits or rolls back. Once unblocked, it re-reads the
 * now-committed row state (status/hold_expires_at) and correctly
 * rejects the seat as unavailable. This makes "two customers hold the
 * same seat" structurally impossible — there is no window where both
 * transactions see 'available' at the same time.
 *
 * A `version` integer column is also incremented on every state change
 * as a defense-in-depth optimistic-concurrency guard for any code path
 * that reads seat state outside of a locked transaction.
 * ---------------------------------------------------------------------
 */

function seatIdsToArray(ids) {
  return Array.isArray(ids) ? ids : [ids];
}

/** Places (or extends) a hold on a set of show_seats for a user. */
async function holdSeats({ showId, seatIds, userId, ttlSeconds }) {
  return withTransaction(async (client) => {
    const ids = seatIdsToArray(seatIds);

    const { rows: seats } = await client.query(
      `SELECT * FROM show_seats WHERE id = ANY($1) AND show_id = $2 FOR UPDATE`,
      [ids, showId]
    );

    if (seats.length !== ids.length) {
      const err = new Error('One or more seats do not exist for this show');
      err.status = 404;
      throw err;
    }

    const now = new Date();
    const unavailable = [];
    for (const seat of seats) {
      const activelyHeldByOther =
        seat.status === 'held' &&
        seat.held_by !== userId &&
        seat.hold_expires_at &&
        new Date(seat.hold_expires_at) > now;

      if (seat.status === 'booked' || activelyHeldByOther) {
        unavailable.push({ id: seat.id, status: seat.status });
      }
    }

    if (unavailable.length > 0) {
      const err = new Error('Some selected seats are no longer available');
      err.status = 409;
      err.unavailable = unavailable;
      throw err;
    }

    const holdToken = uuidv4();
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);

    const { rows: updated } = await client.query(
      `UPDATE show_seats
         SET status = 'held', held_by = $1, hold_token = $2,
             hold_expires_at = $3, version = version + 1
       WHERE id = ANY($4)
       RETURNING *`,
      [userId, holdToken, expiresAt, ids]
    );

    socketService.broadcastSeatUpdate(
      showId,
      updated.map(s => ({ id: s.id, status: s.status, hold_expires_at: s.hold_expires_at }))
    );

    return { holdToken, expiresAt, seats: updated };
  });
}

/** Releases a hold (checkout abandonment, explicit cancel, or user-initiated). */
async function releaseHold({ showId, seatIds, userId, holdToken }) {
  return withTransaction(async (client) => {
    const ids = seatIdsToArray(seatIds);

    const { rows: seats } = await client.query(
      `SELECT * FROM show_seats WHERE id = ANY($1) AND show_id = $2 FOR UPDATE`,
      [ids, showId]
    );

    const releasable = seats.filter(s =>
      s.status === 'held' &&
      (userId ? s.held_by === userId : true) &&
      (holdToken ? s.hold_token === holdToken : true)
    );

    if (releasable.length === 0) return { released: [] };

    const releasableIds = releasable.map(s => s.id);
    const { rows: updated } = await client.query(
      `UPDATE show_seats
         SET status = 'available', held_by = NULL, hold_token = NULL,
             hold_expires_at = NULL, version = version + 1
       WHERE id = ANY($1)
       RETURNING *`,
      [releasableIds]
    );

    socketService.broadcastSeatUpdate(
      showId,
      updated.map(s => ({ id: s.id, status: s.status }))
    );

    return { released: updated };
  });
}

/** Confirms seats as booked. Must be called with a valid, unexpired hold. */
async function confirmSeatsBooked({ showId, seatIds, userId, holdToken, bookingId, client }) {
  const ids = seatIdsToArray(seatIds);
  const { rows: seats } = await client.query(
    `SELECT * FROM show_seats WHERE id = ANY($1) AND show_id = $2 FOR UPDATE`,
    [ids, showId]
  );

  const now = new Date();
  for (const seat of seats) {
    const valid =
      seat.status === 'held' &&
      seat.held_by === userId &&
      seat.hold_token === holdToken &&
      seat.hold_expires_at &&
      new Date(seat.hold_expires_at) > now;
    if (!valid) {
      const err = new Error(`Hold on seat ${seat.id} is invalid or has expired. Please reselect your seats.`);
      err.status = 409;
      throw err;
    }
  }

  const { rows: updated } = await client.query(
    `UPDATE show_seats
       SET status = 'booked', booking_id = $1, held_by = NULL,
           hold_token = NULL, hold_expires_at = NULL, version = version + 1
     WHERE id = ANY($2)
     RETURNING *`,
    [bookingId, ids]
  );

  return updated;
}

/** Frees a previously booked seat (on cancellation) and returns it to 'available'. */
async function releaseBookedSeats({ seatIds, client }) {
  const ids = seatIdsToArray(seatIds);
  const { rows: updated } = await client.query(
    `UPDATE show_seats
       SET status = 'available', booking_id = NULL, held_by = NULL,
           hold_token = NULL, hold_expires_at = NULL, version = version + 1
     WHERE id = ANY($1)
     RETURNING *`,
    [ids]
  );
  return updated;
}

/** Cron-driven sweep: releases every hold whose TTL has passed. */
async function expireStaleHolds() {
  const { rows: expired } = await pool.query(
    `UPDATE show_seats
       SET status = 'available', held_by = NULL, hold_token = NULL,
           hold_expires_at = NULL, version = version + 1
     WHERE status = 'held' AND hold_expires_at < now()
     RETURNING id, show_id`
  );

  const byShow = expired.reduce((acc, s) => {
    (acc[s.show_id] = acc[s.show_id] || []).push({ id: s.id, status: 'available' });
    return acc;
  }, {});
  for (const [showId, seats] of Object.entries(byShow)) {
    socketService.broadcastSeatUpdate(Number(showId), seats);
  }
  return expired.length;
}

async function getShowSeatMap(showId) {
  const { rows } = await pool.query(
    `SELECT ss.id, ss.status, ss.hold_expires_at, ss.held_by, ss.category_id,
            vs.row_label, vs.seat_number,
            vc.name AS category_name, vc.color AS category_color,
            scp.price
       FROM show_seats ss
       JOIN venue_seats vs ON vs.id = ss.venue_seat_id
       JOIN venue_seat_categories vc ON vc.id = ss.category_id
       LEFT JOIN show_category_pricing scp ON scp.show_id = ss.show_id AND scp.category_id = ss.category_id
      WHERE ss.show_id = $1
      ORDER BY vs.row_label, vs.seat_number`,
    [showId]
  );
  return rows;
}

module.exports = {
  holdSeats,
  releaseHold,
  confirmSeatsBooked,
  releaseBookedSeats,
  expireStaleHolds,
  getShowSeatMap,
};
