const { pool, withTransaction } = require('../config/db');

async function createEvent(req, res) {
  const { title, description, type, genre, poster_url } = req.body;
  if (!title || !type) return res.status(400).json({ error: 'title and type are required' });
  if (!['movie', 'concert'].includes(type)) return res.status(400).json({ error: "type must be 'movie' or 'concert'" });

  const { rows } = await pool.query(
    `INSERT INTO events (organiser_id, title, description, type, genre, poster_url)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.user.id, title, description, type, genre, poster_url]
  );
  res.status(201).json(rows[0]);
}

/**
 * Creates a show (screening/performance) for an event: venue + date/time +
 * per-category pricing, and materializes the per-show seat map by copying
 * the venue's seat layout into show_seats (each seat starts 'available').
 */
async function createShow(req, res) {
  const { eventId } = req.params;
  const { venue_id, show_date, show_time, hold_ttl_seconds, pricing } = req.body;
  // pricing: [{ category_id, price }, ...]

  if (!venue_id || !show_date || !show_time || !Array.isArray(pricing) || pricing.length === 0) {
    return res.status(400).json({ error: 'venue_id, show_date, show_time and pricing[] are required' });
  }

  try {
    const event = await pool.query('SELECT * FROM events WHERE id = $1', [eventId]);
    if (event.rows.length === 0) return res.status(404).json({ error: 'Event not found' });
    if (event.rows[0].organiser_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'You do not own this event' });
    }

    const result = await withTransaction(async (client) => {
      const showRes = await client.query(
        `INSERT INTO shows (event_id, venue_id, show_date, show_time, hold_ttl_seconds)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [eventId, venue_id, show_date, show_time, hold_ttl_seconds || process.env.DEFAULT_HOLD_TTL_SECONDS || 600]
      );
      const show = showRes.rows[0];

      for (const p of pricing) {
        await client.query(
          `INSERT INTO show_category_pricing (show_id, category_id, price) VALUES ($1,$2,$3)`,
          [show.id, p.category_id, p.price]
        );
      }

      await client.query(
        `INSERT INTO show_seats (show_id, venue_seat_id, category_id, status)
         SELECT $1, vs.id, vs.category_id, 'available'
           FROM venue_seats vs WHERE vs.venue_id = $2`,
        [show.id, venue_id]
      );

      return show;
    });

    res.status(201).json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create show' });
  }
}

/** Browse events with optional filters: type, genre, city, date, search q. */
async function listEvents(req, res) {
  const { type, genre, city, date, q } = req.query;
  const conditions = [];
  const params = [];

  let sql = `
    SELECT DISTINCT e.*, o.name AS organiser_name
      FROM events e
      JOIN users o ON o.id = e.organiser_id
      JOIN shows s ON s.event_id = e.id
      JOIN venues v ON v.id = s.venue_id
  `;
  if (type) { params.push(type); conditions.push(`e.type = $${params.length}`); }
  if (genre) { params.push(genre); conditions.push(`e.genre ILIKE $${params.length}`); }
  if (city) { params.push(`%${city}%`); conditions.push(`v.city ILIKE $${params.length}`); }
  if (date) { params.push(date); conditions.push(`s.show_date = $${params.length}`); }
  if (q) { params.push(`%${q}%`); conditions.push(`e.title ILIKE $${params.length}`); }

  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY e.created_at DESC';

  const { rows } = await pool.query(sql, params);
  res.json(rows);
}

async function getEvent(req, res) {
  const { id } = req.params;
  const event = await pool.query('SELECT * FROM events WHERE id = $1', [id]);
  if (event.rows.length === 0) return res.status(404).json({ error: 'Event not found' });

  const shows = await pool.query(
    `SELECT s.*, v.name AS venue_name, v.city, v.address
       FROM shows s JOIN venues v ON v.id = s.venue_id
      WHERE s.event_id = $1 AND (s.show_date > CURRENT_DATE OR (s.show_date = CURRENT_DATE))
      ORDER BY s.show_date, s.show_time`,
    [id]
  );
  res.json({ ...event.rows[0], shows: shows.rows });
}

async function getShow(req, res) {
  const { showId } = req.params;
  const { rows } = await pool.query(
    `SELECT s.*, v.name AS venue_name, v.city, v.address, e.title, e.type, e.poster_url
       FROM shows s
       JOIN venues v ON v.id = s.venue_id
       JOIN events e ON e.id = s.event_id
      WHERE s.id = $1`,
    [showId]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Show not found' });

  const pricing = await pool.query(
    `SELECT scp.*, vc.name AS category_name, vc.color
       FROM show_category_pricing scp
       JOIN venue_seat_categories vc ON vc.id = scp.category_id
      WHERE scp.show_id = $1`,
    [showId]
  );

  res.json({ ...rows[0], pricing: pricing.rows });
}

/** Organiser's own events. */
async function myEvents(req, res) {
  const { rows } = await pool.query(
    `SELECT * FROM events WHERE organiser_id = $1 ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
}

/** Organiser booking summary + revenue per show for one of their events. */
async function eventSummary(req, res) {
  const { id } = req.params;
  const event = await pool.query('SELECT * FROM events WHERE id = $1', [id]);
  if (event.rows.length === 0) return res.status(404).json({ error: 'Event not found' });
  if (event.rows[0].organiser_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Not your event' });
  }

  const { rows } = await pool.query(
    `SELECT s.id AS show_id, s.show_date, s.show_time, v.name AS venue_name,
            COUNT(DISTINCT b.id) FILTER (WHERE b.status = 'confirmed') AS confirmed_bookings,
            COALESCE(SUM(b.total_amount) FILTER (WHERE b.status = 'confirmed'), 0) AS revenue,
            COUNT(ss.id) FILTER (WHERE ss.status = 'booked') AS seats_sold,
            COUNT(ss.id) AS total_seats
       FROM shows s
       JOIN venues v ON v.id = s.venue_id
       LEFT JOIN bookings b ON b.show_id = s.id
       LEFT JOIN show_seats ss ON ss.show_id = s.id
      WHERE s.event_id = $1
      GROUP BY s.id, v.name
      ORDER BY s.show_date, s.show_time`,
    [id]
  );
  res.json(rows);
}

module.exports = { createEvent, createShow, listEvents, getEvent, getShow, myEvents, eventSummary };
