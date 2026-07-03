import { useEffect, useState } from 'react';
import client from '../api/client';

export default function BookingHistory() {
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    const { data } = await client.get('/bookings/mine');
    setBookings(data);
    setLoading(false);
  }

  useEffect(() => { load(); }, []);

  async function handleCancel(id) {
    if (!confirm('Cancel this booking? The seat will be offered to the next person on the waitlist.')) return;
    await client.post(`/bookings/${id}/cancel`);
    load();
  }

  if (loading) return <div className="container" style={{ paddingTop: 24 }}>Loading...</div>;

  return (
    <div className="container" style={{ paddingTop: 24, paddingBottom: 40 }}>
      <h1>My bookings</h1>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {bookings.length === 0 && <p className="muted">No bookings yet.</p>}
        {bookings.map(b => (
          <div key={b.id} className="card" style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
            {b.qr_code_data && b.status === 'confirmed' && (
              <img src={b.qr_code_data} alt="QR ticket" style={{ width: 110, height: 110 }} />
            )}
            <div style={{ flex: 1, minWidth: 220 }}>
              <span className={`status-pill status-${b.status}`}>{b.status}</span>
              <h3 style={{ margin: '6px 0' }}>{b.title}</h3>
              <p className="muted">{b.venue_name} — {b.show_date} at {String(b.show_time).slice(0,5)}</p>
              <p className="muted">Ref: <strong>{b.booking_reference}</strong> · Total: ${Number(b.total_amount).toFixed(2)}</p>
              <p className="muted">Seats: {b.seats.map(s => `${s.row}${s.number} (${s.category})`).join(', ')}</p>
            </div>
            {b.status === 'confirmed' && (
              <button className="btn-danger" onClick={() => handleCancel(b.id)}>Cancel booking</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
