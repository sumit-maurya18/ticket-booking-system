import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';

export default function WaitlistOffer() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [offer, setOffer] = useState(null);
  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return; // wait for login
    client.get(`/waitlist/offers/${token}`)
      .then(({ data }) => setOffer(data))
      .catch(err => setError(err.response?.data?.error || 'This offer is no longer valid.'));
  }, [token, user]);

  useEffect(() => {
    if (!offer) return;
    const tick = () => {
      const remaining = Math.max(0, Math.round((new Date(offer.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(remaining);
    };
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [offer]);

  async function handleConfirm() {
    setBusy(true); setError('');
    try {
      const { data } = await client.post('/bookings', {
        showId: offer.showId,
        seatIds: [offer.seatId],
        holdToken: offer.holdToken,
      });
      navigate('/my-bookings', { state: { justBooked: data.booking_reference } });
    } catch (err) {
      setError(err.response?.data?.error || 'This offer has expired. It has been passed to the next person in line.');
    } finally {
      setBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="container" style={{ paddingTop: 24 }}>
        <p>Please <a href="/login">log in</a> with the account that joined the waitlist to view this offer.</p>
      </div>
    );
  }

  if (error) return <div className="container" style={{ paddingTop: 24 }}><p className="error-msg">{error}</p></div>;
  if (!offer) return <div className="container" style={{ paddingTop: 24 }}>Loading offer...</div>;

  const seat = offer.seat;

  return (
    <div className="container" style={{ paddingTop: 24, maxWidth: 480 }}>
      <div className="card">
        <h2>A seat opened up! 🎉</h2>
        <p><strong>{seat.title}</strong></p>
        <p className="muted">{seat.venue_name} — {seat.show_date} at {String(seat.show_time).slice(0,5)}</p>
        <p>Seat: {seat.row_label}{seat.seat_number} ({seat.category_name}) — ${seat.price}</p>
        <div className="timer-banner">
          Offer expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
        </div>
        <button className="btn" style={{ width: '100%' }} disabled={busy || secondsLeft <= 0} onClick={handleConfirm}>
          Confirm booking
        </button>
      </div>
    </div>
  );
}
