/**
 * Seeds demo data: admin, organiser, customer accounts, a venue with a
 * 8x8 seat grid (Premium front 3 rows, Standard back 5 rows), one event
 * with one upcoming show and pricing.
 *
 * Usage: npm run seed
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const passwordHash = await bcrypt.hash('Password123!', 10);

    const usersRes = await client.query(
      `INSERT INTO users (name, email, password_hash, role) VALUES
        ('Admin User', 'admin@demo.com', $1, 'admin'),
        ('Olivia Organiser', 'organiser@demo.com', $1, 'organiser'),
        ('Charlie Customer', 'customer@demo.com', $1, 'customer')
       RETURNING id, role`,
      [passwordHash]
    );
    const admin = usersRes.rows.find(u => u.role === 'admin');
    const organiser = usersRes.rows.find(u => u.role === 'organiser');

    const venueRes = await client.query(
      `INSERT INTO venues (name, address, city, created_by)
       VALUES ('Grand Cineplex', '123 Main St', 'Metropolis', $1) RETURNING id`,
      [admin.id]
    );
    const venueId = venueRes.rows[0].id;

    const catRes = await client.query(
      `INSERT INTO venue_seat_categories (venue_id, name, color) VALUES
        ($1, 'Premium', '#f59e0b'),
        ($1, 'Standard', '#6366f1')
       RETURNING id, name`,
      [venueId]
    );
    const premiumId = catRes.rows.find(c => c.name === 'Premium').id;
    const standardId = catRes.rows.find(c => c.name === 'Standard').id;

    // 8 rows (A-H), 8 seats each. Rows A-C = Premium, D-H = Standard.
    const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const seatValues = [];
    const params = [venueId];
    let idx = 2;
    for (const row of rows) {
      const categoryId = ['A', 'B', 'C'].includes(row) ? premiumId : standardId;
      for (let n = 1; n <= 8; n++) {
        seatValues.push(`($1, $${idx++}, $${idx++}, $${idx++})`);
        params.push(categoryId, row, n);
      }
    }
    await client.query(
      `INSERT INTO venue_seats (venue_id, category_id, row_label, seat_number)
       VALUES ${seatValues.join(',')}`,
      params
    );

    const eventRes = await client.query(
      `INSERT INTO events (organiser_id, title, description, type, genre, poster_url)
       VALUES ($1, 'Interstellar: Live Score', 'A cinematic experience with live orchestral score.', 'movie', 'Sci-Fi', 'https://picsum.photos/seed/interstellar/400/600')
       RETURNING id`,
      [organiser.id]
    );
    const eventId = eventRes.rows[0].id;

    const showRes = await client.query(
      `INSERT INTO shows (event_id, venue_id, show_date, show_time, hold_ttl_seconds)
       VALUES ($1, $2, CURRENT_DATE + INTERVAL '3 days', '19:30', 600)
       RETURNING id`,
      [eventId, venueId]
    );
    const showId = showRes.rows[0].id;

    await client.query(
      `INSERT INTO show_category_pricing (show_id, category_id, price) VALUES
        ($1, $2, 25.00),
        ($1, $3, 12.50)`,
      [showId, premiumId, standardId]
    );

    // Materialize show_seats from venue_seats (this is the live per-show seat map)
    await client.query(
      `INSERT INTO show_seats (show_id, venue_seat_id, category_id, status)
       SELECT $1, vs.id, vs.category_id, 'available'
       FROM venue_seats vs WHERE vs.venue_id = $2`,
      [showId, venueId]
    );

    await client.query('COMMIT');
    console.log('Success : Seed complete.');
    console.log('   admin@demo.com / organiser@demo.com / customer@demo.com  (password: Password123!)');
    console.log(`   Demo show id: ${showId}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error : Seed failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
