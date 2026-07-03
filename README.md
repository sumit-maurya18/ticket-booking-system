# Ticket Booking System

A full-stack ticket booking platform for movies and concerts: visual seat maps,
TTL-based seat holds with auto-release, a FIFO waitlist with automatic seat
reassignment on cancellation, and QR-code email tickets.

**Stack:** Node.js + Express + PostgreSQL (backend) · React + Vite (frontend) ·
Socket.io (real-time seat map) · node-cron (TTL sweepers) · nodemailer + `qrcode`
(tickets).

---

## 1. Repository layout

```
ticket-booking-system/
├── backend/
│   ├── db/schema.sql            # full Postgres schema
│   ├── src/
│   │   ├── config/db.js         # pg pool + transaction helper
│   │   ├── controllers/         # route handlers
│   │   ├── middleware/auth.js   # JWT auth + role guard
│   │   ├── routes/              # Express routers
│   │   ├── services/            # seatService, waitlistService, emailService, qrService, socketService
│   │   ├── jobs/expiryJobs.js   # cron sweepers for hold + waitlist-offer TTL
│   │   ├── utils/migrate.js     # runs schema.sql
│   │   ├── utils/seed.js        # demo data (admin/organiser/customer, venue, event, show)
│   │   ├── app.js
│   │   └── server.js
│   ├── package.json
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── pages/                (EventList, EventDetail, ShowSeatMap, BookingHistory,
│   │   │                          OrganiserDashboard, AdminVenues, WaitlistOffer, Login, Register)
│   │   ├── components/ (Navbar, ProtectedRoute)
│   │   ├── context/ (AuthContext, SocketContext)
│   │   └── api/client.js
│   ├── package.json
│   └── .env.example
├── docker-compose.yml            # local Postgres
├── SYSTEM_DESIGN.md
└── README.md
```

---

## 2. Local setup

### Prerequisites
Node.js 18+, npm, and either Docker (recommended) or a local PostgreSQL 14+ instance.

### 2.1 Start PostgreSQL
```bash
docker compose up -d
```
This starts Postgres on `localhost:5432` with database `ticket_booking`,
user/password `postgres`/`postgres` (matches `backend/.env.example`).

### 2.2 Backend
```bash
cd backend
cp .env.example .env        # edit SMTP_* creds (see §5) and JWT_SECRET
npm install
npm run migrate             # creates all tables from db/schema.sql
npm run seed                # demo admin/organiser/customer + 1 venue + 1 event + 1 show
npm run dev                 # http://localhost:4000
```

Demo accounts created by `npm run seed` (password for all: `Password123!`):
- `admin@demo.com` — venue management
- `organiser@demo.com` — event/show creation, revenue summary
- `customer@demo.com` — booking flow

### 2.3 Frontend
```bash
cd frontend
cp .env.example .env        # defaults already point at localhost:4000
npm install
npm run dev                 # http://localhost:5173
```

Open `http://localhost:5173`, log in with one of the demo accounts above (or
register your own), and browse to the seeded show to try the booking flow.

---

## 3. Deploying (Render / Railway / Vercel)

The sandbox this codebase was written in has no outbound network access, so
the app could not be deployed from here — but it's deploy-ready. Fastest path:

**Backend (Render or Railway):**
1. Push this repo to GitHub.
2. Create a new PostgreSQL instance on Render/Railway; copy its connection string.
3. Create a new Web Service pointing at `backend/`, build command `npm install`,
   start command `npm start`.
4. Set env vars from `backend/.env.example` (`DATABASE_URL` = the DB connection
   string from step 2, plus `JWT_SECRET`, SMTP_* creds, `CLIENT_URL` = your
   deployed frontend URL, `APP_BASE_URL` = same).
5. After first deploy, run `npm run migrate` and `npm run seed` once via the
   platform's shell/console.

**Frontend (Vercel or Render Static Site):**
1. Import the repo, set root directory to `frontend/`.
2. Build command `npm run build`, output directory `dist`.
3. Set `VITE_API_URL` = `https://<your-backend>/api` and
   `VITE_SOCKET_URL` = `https://<your-backend>`.

Both platforms have free tiers sufficient for this app.

---

## 4. Database schema

Full DDL lives in `backend/db/schema.sql`. Summary of the core tables:

| Table | Purpose |
|---|---|
| `users` | customer / organiser / admin, role-based auth |
| `venues`, `venue_seat_categories`, `venue_seats` | admin-managed venue + reusable seat layout template |
| `events` | movie/concert listing (owned by an organiser) |
| `shows` | a specific date/time/venue screening of an event, with a configurable `hold_ttl_seconds` |
| `show_category_pricing` | per-category price for a show |
| **`show_seats`** | **the live seat map** — one row per physical seat *per show*, holding `status` (`available`/`held`/`booked`), `held_by`, `hold_token`, `hold_expires_at`, and a `version` counter |
| `bookings`, `booking_seats` | confirmed/cancelled bookings and the seats + price snapshot attached to each |
| `waitlist_entries` | FIFO queue per `(show_id, category_id)`, with `offer_token`/`offer_expires_at` for time-limited seat offers |

`show_seats` is materialized (copied from `venue_seats`) when a show is
created, so each show has its own independent seat-status lifecycle even
though venues are reused across shows.

---

## 5. Seat hold TTL & auto-release

- Each `show` has a `hold_ttl_seconds` (default 600s / 10 min, configurable
  per show at creation time via `DEFAULT_HOLD_TTL_SECONDS` env var or the
  organiser's "Schedule show" form).
- `POST /api/shows/:showId/hold` places a hold: sets `status='held'`,
  `held_by`, a fresh `hold_token` (UUID), and `hold_expires_at = now() + ttl`.
- **Enforcement is layered, not single-point:**
  1. *Database-level expiry check* — every read of a held seat's availability
     (in `holdSeats`, `confirmSeatsBooked`) compares `hold_expires_at` against
     `now()` inside the same locked transaction, so an expired hold is treated
     as available immediately, even before the sweeper runs.
  2. *Scheduler sweep* — `backend/src/jobs/expiryJobs.js` runs a `node-cron`
     job (`HOLD_EXPIRY_CRON`, default every 10s) that bulk-releases any
     `show_seats` row past its `hold_expires_at`, and broadcasts the change
     over Socket.io so every connected seat map updates in real time even for
     users who never touched those seats.
  3. *Client-side abandonment* — if a customer navigates away or closes the
     tab mid-checkout, the frontend's `useEffect` cleanup in `ShowSeatMap.jsx`
     proactively calls `POST /shows/:id/release`, so seats free up
     immediately rather than waiting for the TTL — the sweep is the backstop,
     not the primary mechanism.

---

## 6. Concurrency protection (no double-booking)

Every seat mutation (hold, release, confirm-as-booked) runs inside a single
PostgreSQL transaction that starts with:

```sql
SELECT * FROM show_seats WHERE id = ANY($ids) FOR UPDATE
```

`FOR UPDATE` takes a row-level exclusive lock on the targeted seats. If two
customers race to hold the same seat, the second transaction's `SELECT ...
FOR UPDATE` **blocks** until the first commits or rolls back — then re-reads
the now-committed row and correctly rejects the seat. There is no window
where both transactions see `'available'` simultaneously, so double-booking
is structurally impossible rather than merely "unlikely."

A `version` integer is also bumped on every state change as defense-in-depth
for any future code path that reads seat state outside a locked transaction.

The waitlist's queue-consumption step uses `FOR UPDATE SKIP LOCKED` when
picking the next waiting entry, so concurrent seat cancellations (each
freeing a different seat in the same category) each grab a *different*
waiting customer instead of serializing behind one another or double-assigning
the same person.

See full write-up in `SYSTEM_DESIGN.md`.

---

## 7. Waitlist auto-assignment & time-limited offers

1. When a category has zero available seats, the customer clicks **"Join
   waitlist"** → `POST /api/waitlist/shows/:showId/join { categoryId }`,
   creating a `waitlist_entries` row ordered by a monotonic
   `position_order` (FIFO).
2. On booking cancellation (`POST /api/bookings/:id/cancel`), each freed
   seat triggers `waitlistService.assignNextInQueue` for its category:
   the oldest `waiting` entry is locked and flipped to `offered`, the freed
   seat is placed on hold under a new `offer_token`/`offer_expires_at`
   (`WAITLIST_OFFER_TTL_SECONDS`, default 15 min), and an email goes out
   with a link to `/waitlist/offer/:token`.
3. If the customer completes checkout via that link before the offer
   expires, the booking is created exactly like a normal checkout (reusing
   the offer token as the hold token) and the waitlist entry is marked
   `fulfilled`.
4. If the offer TTL elapses first, `expiryJobs.js`'s waitlist sweep
   (`WAITLIST_EXPIRY_CRON`, default every 15s) marks the entry `expired`,
   releases the seat back to `available`, and **recursively calls
   `assignNextInQueue` again** — cascading the offer to the next person in
   line automatically, with no manual intervention.

---

## 8. QR code & email delivery

- On successful booking, `qrService.generateBookingQR` encodes
  `{ ref, showId, bookingId }` as a QR PNG (base64 data URL) using the
  `qrcode` npm package, stored on `bookings.qr_code_data`.
- `emailService.sendBookingConfirmation` sends an HTML email via
  `nodemailer` with the QR embedded as an inline `cid:` attachment, plus
  booking reference, venue, date/time, seats, and total.
- Any SMTP provider works — see `backend/.env.example`. For zero-setup
  testing, use [Ethereal](https://ethereal.email) (fake inbox, view sent
  mail via the preview URL Ethereal issues) or Gmail with an App Password.
  Email failures are logged but never crash the booking transaction —
  the booking is already committed by the time the email is attempted.

---

## 9. API reference

Base URL: `/api`. Authenticated routes expect `Authorization: Bearer <JWT>`.

### Auth
| Method | Path | Auth | Body |
|---|---|---|---|
| POST | `/auth/register` | — | `{ name, email, password, role? }` (`customer`\|`organiser`) |
| POST | `/auth/login` | — | `{ email, password }` |
| GET | `/auth/me` | any | — |

### Venues (admin)
| Method | Path | Auth | Body |
|---|---|---|---|
| GET | `/venues` | — | — |
| GET | `/venues/:id` | — | — (includes categories + seat layout) |
| POST | `/venues` | admin | `{ name, address, city, categories:[{name,color}], layout:[{row,seats,category}] }` |
| PUT | `/venues/:id` | admin | `{ name?, address?, city? }` |
| DELETE | `/venues/:id` | admin | — |

### Events & shows
| Method | Path | Auth | Body |
|---|---|---|---|
| GET | `/events?type=&genre=&city=&date=&q=` | — | — |
| GET | `/events/mine` | organiser/admin | — |
| GET | `/events/:id` | — | — (includes upcoming `shows[]`) |
| GET | `/events/:id/summary` | owner organiser/admin | — (per-show bookings + revenue) |
| POST | `/events` | organiser/admin | `{ title, description, type, genre, poster_url }` |
| POST | `/events/:eventId/shows` | organiser/admin | `{ venue_id, show_date, show_time, hold_ttl_seconds?, pricing:[{category_id,price}] }` |
| GET | `/events/shows/:showId` | — | — |

### Seat map & holds
| Method | Path | Auth | Body |
|---|---|---|---|
| GET | `/shows/:showId/seats` | — | — (live per-seat status) |
| POST | `/shows/:showId/hold` | customer | `{ seatIds:[...] }` → `{ holdToken, expiresAt, seats }` |
| POST | `/shows/:showId/release` | customer | `{ seatIds:[...], holdToken }` |

### Bookings
| Method | Path | Auth | Body |
|---|---|---|---|
| POST | `/bookings` | customer | `{ showId, seatIds:[...], holdToken }` → confirmed booking + QR |
| GET | `/bookings/mine` | customer | — |
| GET | `/bookings/:id` | owner/admin | — |
| POST | `/bookings/:id/cancel` | owner/admin | — (triggers waitlist auto-assignment) |

### Waitlist
| Method | Path | Auth | Body |
|---|---|---|---|
| POST | `/waitlist/shows/:showId/join` | customer | `{ categoryId, quantity? }` |
| GET | `/waitlist/shows/:showId/position?categoryId=` | customer | — |
| GET | `/waitlist/offers/:token` | customer | — (offer detail for the "complete booking" screen) |

### Real-time (Socket.io)
- Client emits `join-show` / `leave-show` with a `showId`.
- Server emits `seat-update` (`{ showId, seats:[{id,status,...}] }`) and
  `waitlist-update` (`{ showId, categoryId, event }`) to everyone in that
  show's room.

---

## 10. Environment variables

See `backend/.env.example` and `frontend/.env.example` for the full list with
inline comments (DB connection, JWT secret, hold/offer TTL defaults, cron
schedules, SMTP credentials, base URLs).
