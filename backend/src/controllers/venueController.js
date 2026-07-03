const { pool, withTransaction } = require('../config/db');

async function listVenues(req, res) {
  const { rows } = await pool.query('SELECT * FROM venues ORDER BY created_at DESC');
  res.json(rows);
}

async function getVenue(req, res) {
  const { id } = req.params;
  const venue = await pool.query('SELECT * FROM venues WHERE id = $1', [id]);
  if (venue.rows.length === 0) return res.status(404).json({ error: 'Venue not found' });

  const categories = await pool.query(
    'SELECT * FROM venue_seat_categories WHERE venue_id = $1 ORDER BY id', [id]
  );
  const seats = await pool.query(
    'SELECT * FROM venue_seats WHERE venue_id = $1 ORDER BY row_label, seat_number', [id]
  );
  res.json({ ...venue.rows[0], categories: categories.rows, seats: seats.rows });
}

/**
 * Creates a venue with its seat categories and a seat grid layout.
 * Body:
 * {
 *   name, address, city,
 *   categories: [{ name: 'Premium', color: '#f59e0b' }, ...],
 *   layout: [{ row: 'A', seats: 8, category: 'Premium' }, ...]
 * }
 */
async function createVenue(req, res) {
  const { name, address, city, categories = [], layout = [] } = req.body;
  if (!name || categories.length === 0 || layout.length === 0) {
    return res.status(400).json({ error: 'name, categories and layout are required' });
  }

  try {
    const result = await withTransaction(async (client) => {
      const venueRes = await client.query(
        `INSERT INTO venues (name, address, city, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
        [name, address, city, req.user.id]
      );
      const venue = venueRes.rows[0];

      const categoryIdByName = {};
      for (const cat of categories) {
        const catRes = await client.query(
          `INSERT INTO venue_seat_categories (venue_id, name, color) VALUES ($1,$2,$3) RETURNING *`,
          [venue.id, cat.name, cat.color || '#6366f1']
        );
        categoryIdByName[cat.name] = catRes.rows[0].id;
      }

      const seatRows = [];
      for (const line of layout) {
        const categoryId = categoryIdByName[line.category];
        if (!categoryId) throw Object.assign(new Error(`Unknown category '${line.category}' in layout`), { status: 400 });
        for (let n = 1; n <= line.seats; n++) {
          seatRows.push({ row: line.row, n, categoryId });
        }
      }
      for (const s of seatRows) {
        await client.query(
          `INSERT INTO venue_seats (venue_id, category_id, row_label, seat_number) VALUES ($1,$2,$3,$4)`,
          [venue.id, s.categoryId, s.row, s.n]
        );
      }

      return venue;
    });

    res.status(201).json(result);
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Failed to create venue' });
  }
}

async function updateVenue(req, res) {
  const { id } = req.params;
  const { name, address, city } = req.body;
  const { rows } = await pool.query(
    `UPDATE venues SET name = COALESCE($1,name), address = COALESCE($2,address), city = COALESCE($3,city)
     WHERE id = $4 RETURNING *`,
    [name, address, city, id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Venue not found' });
  res.json(rows[0]);
}

async function deleteVenue(req, res) {
  const { id } = req.params;
  await pool.query('DELETE FROM venues WHERE id = $1', [id]);
  res.status(204).send();
}

module.exports = { listVenues, getVenue, createVenue, updateVenue, deleteVenue };
