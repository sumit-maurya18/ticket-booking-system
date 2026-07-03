const { pool, withTransaction } = require('../config/db');
const seatService = require('../services/seatService');
const waitlistService = require('../services/waitlistService');
const qrService = require('../services/qrService');
const emailService = require('../services/emailService');
const socketService = require('../services/socketService');

function generateBookingReference() {
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `TB-${Date.now().toString(36).toUpperCase().slice(-4)}${rand}`;
}

/**
 * Confirms a checkout: converts held seats (identified by holdToken) into
 * a booked, paid booking. Runs inside a single transaction using
 * seatService.confirmSeatsBooked, which re-validates the hold under a row
 * lock — so an expired/stolen hold is rejected atomically instead of via
 * a race-prone check-then-act sequence.
 */
async function createBooking(req, res) {
  const { showId, seatIds, holdToken } = req.body;
  if (!showId || !Array.isArray(seatIds) || seatIds.length === 0 || !holdToken) {
    return res.status(400).json({ error: 'showId, seatIds[] and holdToken are required' });
  }

  try {
    const booking = await withTransaction(async (client) => {
      // Price lookup per seat category for this show.
      const { rows: seatDetails } = await client.query(
        `SELECT ss.id, ss.category_id, scp.price
           FROM show_seats ss
           JOIN show_category_pricing scp ON scp.show_id = ss.show_id AND scp.category_id = ss.category_id
          WHERE ss.id = ANY($1) AND ss.show_id = $2`,
        [seatIds, showId]
      );
      if (seatDetails.length !== seatIds.length) {
        throw Object.assign(new Error('Pricing not found for one or more seats'), { status: 400 });
      }
      const total = seatDetails.reduce((sum, s) => sum + Number(s.price), 0);

      // Atomically validates the hold and flips seats to 'booked'.
      await seatService.confirmSeatsBooked({
        showId: Number(showId),
        seatIds,
        userId: req.user.id,
        holdToken,
        bookingId: null, // set after we know the booking id — see update below
        client,
      });

      const reference = generateBookingReference();
      const { rows: bookingRows } = await client.query(
        `INSERT INTO bookings (booking_reference, customer_id, show_id, status, total_amount)
         VALUES ($1,$2,$3,'confirmed',$4) RETURNING *`,
        [reference, req.user.id, showId, total]
      );
      const bookingRow = bookingRows[0];

      // Backfill booking_id on the now-booked seats + record booking_seats.
      await client.query(`UPDATE show_seats SET booking_id = $1 WHERE id = ANY($2)`, [bookingRow.id, seatIds]);
      for (const s of seatDetails) {
        await client.query(
          `INSERT INTO booking_seats (booking_id, show_seat_id, price) VALUES ($1,$2,$3)`,
          [bookingRow.id, s.id, s.price]
        );
      }

      // If this booking fulfilled a waitlist offer, mark it fulfilled.
      await client.query(
        `UPDATE waitlist_entries SET status = 'fulfilled'
          WHERE offer_token = $1 AND status = 'offered'`,
        [holdToken]
      );

      return bookingRow;
    });

    socketService.broadcastSeatUpdate(Number(showId), seatIds.map(id => ({ id, status: 'booked' })));

    // Build the ticket (QR + email) after the transaction commits.
    const qrDataUrl = await qrService.generateBookingQR(booking);
    await pool.query('UPDATE bookings SET qr_code_data = $1 WHERE id = $2', [qrDataUrl, booking.id]);

    const { rows: ctxRows } = await pool.query(
      `SELECT u.name, u.email, e.title, s.show_date, s.show_time, v.name AS venue_name
         FROM bookings b
         JOIN users u ON u.id = b.customer_id
         JOIN shows s ON s.id = b.show_id
         JOIN events e ON e.id = s.event_id
         JOIN venues v ON v.id = s.venue_id
        WHERE b.id = $1`,
      [booking.id]
    );
    const seatLabels = await pool.query(
      `SELECT vs.row_label, vs.seat_number, vc.name AS category_name
         FROM booking_seats bs
         JOIN show_seats ss ON ss.id = bs.show_seat_id
         JOIN venue_seats vs ON vs.id = ss.venue_seat_id
         JOIN venue_seat_categories vc ON vc.id = ss.category_id
        WHERE bs.booking_id = $1`,
      [booking.id]
    );
    const ctx = ctxRows[0];
    await emailService.sendBookingConfirmation({
      to: ctx.email,
      name: ctx.name,
      booking,
      show: { venue_name: ctx.venue_name, show_date: ctx.show_date, show_time: ctx.show_time },
      event: { title: ctx.title },
      seats: seatLabels.rows,
      qrDataUrl,
    });

    res.status(201).json({ ...booking, qr_code_data: qrDataUrl });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Booking failed' });
  }
}

async function myBookings(req, res) {
  const { rows } = await pool.query(
    `SELECT b.*, e.title, e.poster_url, s.show_date, s.show_time, v.name AS venue_name,
            json_agg(json_build_object('row', vs.row_label, 'number', vs.seat_number, 'category', vc.name)) AS seats
       FROM bookings b
       JOIN shows s ON s.id = b.show_id
       JOIN events e ON e.id = s.event_id
       JOIN venues v ON v.id = s.venue_id
       JOIN booking_seats bs ON bs.booking_id = b.id
       JOIN show_seats ss ON ss.id = bs.show_seat_id
       JOIN venue_seats vs ON vs.id = ss.venue_seat_id
       JOIN venue_seat_categories vc ON vc.id = ss.category_id
      WHERE b.customer_id = $1
      GROUP BY b.id, e.title, e.poster_url, s.show_date, s.show_time, v.name
      ORDER BY b.created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
}

async function getBooking(req, res) {
  const { id } = req.params;
  const { rows } = await pool.query('SELECT * FROM bookings WHERE id = $1', [id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Booking not found' });
  const booking = rows[0];
  if (booking.customer_id !== req.user.id && req.user.role === 'customer') {
    return res.status(403).json({ error: 'Not your booking' });
  }
  res.json(booking);
}

/**
 * Cancels a booking, frees its seats, then triggers waitlist auto-assignment
 * per freed seat's category so the next queued customer is offered the slot.
 */
async function cancelBooking(req, res) {
  const { id } = req.params;

  try {
    const { booking, freedSeats } = await withTransaction(async (client) => {
      const { rows } = await client.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [id]);
      const booking = rows[0];
      if (!booking) throw Object.assign(new Error('Booking not found'), { status: 404 });
      if (booking.customer_id !== req.user.id && req.user.role === 'customer') {
        throw Object.assign(new Error('Not your booking'), { status: 403 });
      }
      if (booking.status === 'cancelled') {
        throw Object.assign(new Error('Booking already cancelled'), { status: 400 });
      }

      const { rows: seatRows } = await client.query(
        `SELECT ss.id, ss.category_id FROM booking_seats bs
           JOIN show_seats ss ON ss.id = bs.show_seat_id
          WHERE bs.booking_id = $1`,
        [id]
      );

      await client.query(`UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
      await seatService.releaseBookedSeats({ seatIds: seatRows.map(s => s.id), client });

      return { booking, freedSeats: seatRows };
    });

    socketService.broadcastSeatUpdate(booking.show_id, freedSeats.map(s => ({ id: s.id, status: 'available' })));

    // Offer each freed seat to the next customer waiting for that category.
    for (const seat of freedSeats) {
      await waitlistService.assignNextInQueue({
        showId: booking.show_id,
        categoryId: seat.category_id,
        freedShowSeatId: seat.id,
      });
    }

    res.json({ message: 'Booking cancelled', bookingId: booking.id });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Cancellation failed' });
  }
}

module.exports = { createBooking, myBookings, getBooking, cancelBooking };
