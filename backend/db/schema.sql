-- =====================================================================
-- Ticket Booking System — PostgreSQL Schema
-- =====================================================================

CREATE TYPE user_role AS ENUM ('customer', 'organiser', 'admin');
CREATE TYPE seat_status AS ENUM ('available', 'held', 'booked');
CREATE TYPE booking_status AS ENUM ('confirmed', 'cancelled');
CREATE TYPE waitlist_status AS ENUM ('waiting', 'offered', 'expired', 'fulfilled', 'cancelled');
CREATE TYPE event_type AS ENUM ('movie', 'concert');

-- ---------------------------------------------------------------------
-- Users (customer / organiser / admin)
-- ---------------------------------------------------------------------
CREATE TABLE users (
    id              SERIAL PRIMARY KEY,
    name            VARCHAR(150) NOT NULL,
    email           VARCHAR(255) UNIQUE NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    role            user_role NOT NULL DEFAULT 'customer',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Venues (created by admin)
-- ---------------------------------------------------------------------
CREATE TABLE venues (
    id              SERIAL PRIMARY KEY,
    name            VARCHAR(200) NOT NULL,
    address         VARCHAR(300),
    city            VARCHAR(100),
    created_by      INTEGER REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seat categories per venue (Premium, Standard, etc.) — base layout definition
CREATE TABLE venue_seat_categories (
    id              SERIAL PRIMARY KEY,
    venue_id        INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
    name            VARCHAR(50) NOT NULL,          -- e.g. 'Premium'
    color           VARCHAR(20) DEFAULT '#6366f1', -- for seat map rendering
    UNIQUE(venue_id, name)
);

-- Physical seat layout of the venue (row/column grid), each seat tagged with a category
CREATE TABLE venue_seats (
    id              SERIAL PRIMARY KEY,
    venue_id        INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
    category_id     INTEGER NOT NULL REFERENCES venue_seat_categories(id),
    row_label       VARCHAR(5) NOT NULL,   -- 'A', 'B', ...
    seat_number     INTEGER NOT NULL,      -- 1, 2, 3 ...
    UNIQUE(venue_id, row_label, seat_number)
);

-- ---------------------------------------------------------------------
-- Events (movie/concert listing, created by organiser)
-- ---------------------------------------------------------------------
CREATE TABLE events (
    id              SERIAL PRIMARY KEY,
    organiser_id    INTEGER NOT NULL REFERENCES users(id),
    title           VARCHAR(200) NOT NULL,
    description     TEXT,
    type            event_type NOT NULL,
    genre           VARCHAR(100),
    poster_url      VARCHAR(500),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A "show" = a specific screening/performance of an event at a venue/date/time
CREATE TABLE shows (
    id              SERIAL PRIMARY KEY,
    event_id        INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    venue_id        INTEGER NOT NULL REFERENCES venues(id),
    show_date       DATE NOT NULL,
    show_time       TIME NOT NULL,
    hold_ttl_seconds INTEGER NOT NULL DEFAULT 600, -- configurable seat hold TTL (default 10 min)
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-category pricing for a show
CREATE TABLE show_category_pricing (
    id              SERIAL PRIMARY KEY,
    show_id         INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    category_id     INTEGER NOT NULL REFERENCES venue_seat_categories(id),
    price           NUMERIC(10,2) NOT NULL,
    UNIQUE(show_id, category_id)
);

-- ---------------------------------------------------------------------
-- Show seats — one row per physical seat PER SHOW (this is the live seat map)
-- This is the single source of truth for real-time seat status.
-- ---------------------------------------------------------------------
CREATE TABLE show_seats (
    id              SERIAL PRIMARY KEY,
    show_id         INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    venue_seat_id   INTEGER NOT NULL REFERENCES venue_seats(id),
    category_id     INTEGER NOT NULL REFERENCES venue_seat_categories(id),
    status          seat_status NOT NULL DEFAULT 'available',
    held_by         INTEGER REFERENCES users(id),
    hold_token      UUID,                     -- unique token for the current hold/lock
    hold_expires_at TIMESTAMPTZ,               -- TTL expiry timestamp
    booking_id      INTEGER,                   -- set once booked (FK added after bookings table)
    version         INTEGER NOT NULL DEFAULT 0, -- optimistic-lock guard, incremented on every state change
    UNIQUE(show_id, venue_seat_id)
);

CREATE INDEX idx_show_seats_show_status ON show_seats(show_id, status);
CREATE INDEX idx_show_seats_hold_expiry ON show_seats(hold_expires_at) WHERE status = 'held';

-- ---------------------------------------------------------------------
-- Bookings
-- ---------------------------------------------------------------------
CREATE TABLE bookings (
    id                  SERIAL PRIMARY KEY,
    booking_reference   VARCHAR(20) UNIQUE NOT NULL,   -- human readable ref, encoded in QR
    customer_id         INTEGER NOT NULL REFERENCES users(id),
    show_id             INTEGER NOT NULL REFERENCES shows(id),
    status              booking_status NOT NULL DEFAULT 'confirmed',
    total_amount        NUMERIC(10,2) NOT NULL,
    qr_code_data        TEXT,                            -- base64 QR image (or URL)
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_at        TIMESTAMPTZ
);

ALTER TABLE show_seats ADD CONSTRAINT fk_show_seats_booking
    FOREIGN KEY (booking_id) REFERENCES bookings(id);

-- Seats that belong to a confirmed booking (snapshot of price at booking time)
CREATE TABLE booking_seats (
    id              SERIAL PRIMARY KEY,
    booking_id      INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    show_seat_id    INTEGER NOT NULL REFERENCES show_seats(id),
    price           NUMERIC(10,2) NOT NULL,
    UNIQUE(show_seat_id)  -- a show_seat can only ever belong to one *active* booking;
                          -- enforced additionally at app layer on cancel/rebook
);

-- ---------------------------------------------------------------------
-- Waitlist — per show + seat category
-- ---------------------------------------------------------------------
CREATE TABLE waitlist_entries (
    id              SERIAL PRIMARY KEY,
    show_id         INTEGER NOT NULL REFERENCES shows(id),
    category_id     INTEGER NOT NULL REFERENCES venue_seat_categories(id),
    customer_id     INTEGER NOT NULL REFERENCES users(id),
    quantity        INTEGER NOT NULL DEFAULT 1,
    status          waitlist_status NOT NULL DEFAULT 'waiting',
    position_order  BIGSERIAL,                 -- FIFO ordering (monotonic, independent of id gaps)
    offered_seat_id INTEGER REFERENCES show_seats(id),
    offer_token     UUID,
    offer_expires_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(show_id, category_id, customer_id)
);

CREATE INDEX idx_waitlist_queue ON waitlist_entries(show_id, category_id, status, position_order);

-- ---------------------------------------------------------------------
-- Seed reference: nothing here, see db/seed.sql
-- ---------------------------------------------------------------------
