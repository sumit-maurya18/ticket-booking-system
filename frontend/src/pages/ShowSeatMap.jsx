import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useSocket } from '../context/SocketContext';
import { useAuth } from '../context/AuthContext';

export default function ShowSeatMap() {
  const { showId } = useParams();
  const navigate = useNavigate();
  const socketRef = useSocket();
  const { user } = useAuth();

  const [show, setShow] = useState(null);
  const [seats, setSeats] = useState([]);
  const [selected, setSelected] = useState([]);       // seat ids chosen but not yet held
  const [hold, setHold] = useState(null);              // { holdToken, expiresAt, seatIds }
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const timerRef = useRef(null);

  const loadAll = useCallback(async () => {
    const [showRes, seatsRes] = await Promise.all([
      client.get(`/events/shows/${showId}`),
      client.get(`/shows/${showId}/seats`),
    ]);
    setShow(showRes.data);
    setSeats(seatsRes.data);
  }, [showId]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // Real-time seat map updates
  useEffect(() => {
    const socket = socketRef?.current;
    if (!socket) return;
    socket.emit('join-show', Number(showId));
    const handler = ({ seats: updates }) => {
      setSeats(prev => prev.map(s => {
        const u = updates.find(x => x.id === s.id);
        return u ? { ...s, ...u } : s;
      }));
    };
    socket.on('seat-update', handler);
    return () => {
      socket.emit('leave-show', Number(showId));
      socket.off('seat-update', handler);
    };
  }, [socketRef, showId]);

  // Hold countdown timer
  useEffect(() => {
    clearInterval(timerRef.current);
    if (!hold) { setSecondsLeft(0); return; }
    const tick = () => {
      const remaining = Math.max(0, Math.round((new Date(hold.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        clearInterval(timerRef.current);
        setHold(null);
        setSelected([]);
        setError('Your seat hold expired. Please select seats again.');
      }
    };
    tick();
    timerRef.current = setInterval(tick, 1000);
    return () => clearInterval(timerRef.current);
  }, [hold]);

  // Release hold automatically if the user navigates away mid-checkout (abandonment).
  useEffect(() => {
    return () => {
      if (hold) {
        client.post(`/shows/${showId}/release`, { seatIds: hold.seatIds, holdToken: hold.holdToken }).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);

  const seatsByRow = useMemo(() => {
    const map = {};
    for (const s of seats) {
      (map[s.row_label] = map[s.row_label] || []).push(s);
    }
    Object.values(map).forEach(row => row.sort((a, b) => a.seat_number - b.seat_number));
    return map;
  }, [seats]);

  const categories = useMemo(() => {
    const map = {};
    for (const s of seats) {
      if (!map[s.category_id]) map[s.category_id] = { id: s.category_id, name: s.category_name, color: s.category_color, price: s.price, available: 0, total: 0 };
      map[s.category_id].total += 1;
      if (s.status === 'available') map[s.category_id].available += 1;
    }
    return Object.values(map);
  }, [seats]);

  function toggleSeat(seat) {
    if (hold) return; // locked in during checkout
    if (seat.status !== 'available') return;
    setSelected(prev => prev.includes(seat.id) ? prev.filter(id => id !== seat.id) : [...prev, seat.id]);
  }

  const selectedTotal = useMemo(
    () => seats.filter(s => selected.includes(s.id)).reduce((sum, s) => sum + Number(s.price || 0), 0),
    [seats, selected]
  );

  async function handleHold() {
    if (!user) { navigate('/login'); return; }
    setError(''); setBusy(true);
    try {
      const { data } = await client.post(`/shows/${showId}/hold`, { seatIds: selected });
      setHold({ holdToken: data.holdToken, expiresAt: data.expiresAt, seatIds: selected });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not hold seats — someone may have taken them.');
      loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseHold() {
    if (!hold) return;
    await client.post(`/shows/${showId}/release`, { seatIds: hold.seatIds, holdToken: hold.holdToken }).catch(() => {});
    setHold(null);
    setSelected([]);
  }

  async function handleConfirm() {
    if (!hold) return;
    setBusy(true); setError('');
    try {
      const { data } = await client.post('/bookings', { showId: Number(showId), seatIds: hold.seatIds, holdToken: hold.holdToken });
      setHold(null);
      setSelected([]);
      navigate('/my-bookings', { state: { justBooked: data.booking_reference } });
    } catch (err) {
      setError(err.response?.data?.error || 'Booking failed — the hold may have expired.');
      setHold(null);
      loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinWaitlist(categoryId) {
    if (!user) { navigate('/login'); return; }
    try {
      const { data } = await client.post(`/waitlist/shows/${showId}/join`, { categoryId });
      alert(`You're #${data.position} on the waitlist for this category. We'll email you if a seat opens up.`);
    } catch (err) {
      alert(err.response?.data?.error || 'Could not join waitlist');
    }
  }

  if (!show) return <div className="container" style={{ paddingTop: 24 }}>Loading...</div>;

  return (
    <div className="container" style={{ paddingTop: 24, paddingBottom: 60 }}>
      <h2>{show.title}</h2>
      <p className="muted">{show.venue_name}, {show.city} — {show.show_date} at {show.show_time?.slice(0,5)}</p>

      {hold && (
        <div className="timer-banner">
          Seats held — complete checkout within {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
        </div>
      )}
      {error && <div className="error-msg">{error}</div>}

      <div className="legend">
        <div className="legend-item"><span className="legend-swatch" style={{ background: 'var(--available)', border: '2px solid var(--available-border)' }}></span> Available</div>
        <div className="legend-item"><span className="legend-swatch" style={{ background: 'var(--held)', border: '2px solid var(--held-border)' }}></span> Held</div>
        <div className="legend-item"><span className="legend-swatch" style={{ background: 'var(--booked)', border: '2px solid var(--booked-border)' }}></span> Booked</div>
        <div className="legend-item"><span className="legend-swatch" style={{ background: 'var(--primary)' }}></span> Your selection</div>
      </div>

      <div className="card">
        <div style={{ textAlign: 'center', background: '#111', color: '#fff', borderRadius: 8, padding: 6, marginBottom: 20, fontSize: 12 }}>SCREEN / STAGE</div>
        <div className="seat-map">
          {Object.keys(seatsByRow).sort().map(row => (
            <div className="seat-row" key={row}>
              <span className="row-label">{row}</span>
              {seatsByRow[row].map(seat => (
                <div
                  key={seat.id}
                  className={`seat ${selected.includes(seat.id) ? 'selected' : seat.status}`}
                  title={`${seat.row_label}${seat.seat_number} — ${seat.category_name} — $${seat.price}`}
                  onClick={() => toggleSeat(seat)}
                >
                  {seat.seat_number}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-3" style={{ marginTop: 20 }}>
        {categories.map(cat => (
          <div className="card" key={cat.id}>
            <strong style={{ color: cat.color }}>{cat.name}</strong>
            <p className="muted">${cat.price} · {cat.available}/{cat.total} available</p>
            {cat.available === 0 && (
              <button className="btn-outline" onClick={() => handleJoinWaitlist(cat.id)}>Join waitlist</button>
            )}
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <strong>{(hold ? hold.seatIds : selected).length} seat(s) selected</strong>
          <div className="muted">Total: ${selectedTotal.toFixed(2)}</div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {!hold && (
            <button className="btn" disabled={selected.length === 0 || busy} onClick={handleHold}>
              Hold seats
            </button>
          )}
          {hold && (
            <>
              <button className="btn-outline" onClick={handleReleaseHold}>Cancel</button>
              <button className="btn" disabled={busy} onClick={handleConfirm}>Confirm booking</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
