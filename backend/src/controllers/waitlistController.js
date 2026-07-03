const waitlistService = require('../services/waitlistService');
const { pool } = require('../config/db');

async function join(req, res) {
  const { showId } = req.params;
  const { categoryId, quantity } = req.body;
  if (!categoryId) return res.status(400).json({ error: 'categoryId is required' });

  const entry = await waitlistService.joinWaitlist({
    showId: Number(showId),
    categoryId,
    userId: req.user.id,
    quantity: quantity || 1,
  });
  const position = await waitlistService.getQueuePosition({ showId: Number(showId), categoryId, userId: req.user.id });
  res.status(201).json({ ...entry, position });
}

async function myPosition(req, res) {
  const { showId } = req.params;
  const { categoryId } = req.query;
  const position = await waitlistService.getQueuePosition({ showId: Number(showId), categoryId, userId: req.user.id });
  res.json({ position });
}

/** Fetches an offer by its token so the frontend can render the "complete your booking" screen. */
async function getOffer(req, res) {
  const { token } = req.params;
  const offer = await waitlistService.getOfferByToken(token);
  if (!offer) return res.status(404).json({ error: 'Offer not found or already used' });
  if (offer.status !== 'offered') return res.status(410).json({ error: `Offer is ${offer.status}` });
  if (new Date(offer.offer_expires_at) < new Date()) {
    return res.status(410).json({ error: 'Offer has expired' });
  }

  const { rows: seatRows } = await pool.query(
    `SELECT ss.id AS show_seat_id, vs.row_label, vs.seat_number, vc.name AS category_name, scp.price,
            e.title, s.show_date, s.show_time, v.name AS venue_name
       FROM show_seats ss
       JOIN venue_seats vs ON vs.id = ss.venue_seat_id
       JOIN venue_seat_categories vc ON vc.id = ss.category_id
       JOIN shows s ON s.id = ss.show_id
       JOIN events e ON e.id = s.event_id
       JOIN venues v ON v.id = s.venue_id
       JOIN show_category_pricing scp ON scp.show_id = ss.show_id AND scp.category_id = ss.category_id
      WHERE ss.id = $1`,
    [offer.offered_seat_id]
  );

  res.json({
    waitlistEntryId: offer.id,
    showId: offer.show_id,
    seatId: offer.offered_seat_id,
    holdToken: offer.offer_token, // reuse as the checkout hold token
    expiresAt: offer.offer_expires_at,
    seat: seatRows[0],
  });
}

module.exports = { join, myPosition, getOffer };
