const { pool } = require('../config/db');
const seatService = require('../services/seatService');

async function getSeatMap(req, res) {
  const { showId } = req.params;
  const seats = await seatService.getShowSeatMap(showId);
  res.json(seats);
}

async function holdSeats(req, res) {
  const { showId } = req.params;
  const { seatIds } = req.body;
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    return res.status(400).json({ error: 'seatIds[] is required' });
  }

  try {
    const show = await pool.query('SELECT hold_ttl_seconds FROM shows WHERE id = $1', [showId]);
    if (show.rows.length === 0) return res.status(404).json({ error: 'Show not found' });
    const ttlSeconds = show.rows[0].hold_ttl_seconds || Number(process.env.DEFAULT_HOLD_TTL_SECONDS || 600);

    const result = await seatService.holdSeats({
      showId: Number(showId),
      seatIds,
      userId: req.user.id,
      ttlSeconds,
    });
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, unavailable: err.unavailable });
  }
}

async function releaseSeats(req, res) {
  const { showId } = req.params;
  const { seatIds, holdToken } = req.body;
  if (!Array.isArray(seatIds) || seatIds.length === 0) {
    return res.status(400).json({ error: 'seatIds[] is required' });
  }
  try {
    const result = await seatService.releaseHold({
      showId: Number(showId),
      seatIds,
      userId: req.user.id,
      holdToken,
    });
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
}

module.exports = { getSeatMap, holdSeats, releaseSeats };
