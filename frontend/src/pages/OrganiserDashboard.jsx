import { useEffect, useState } from 'react';
import client from '../api/client';

export default function OrganiserDashboard() {
  const [events, setEvents] = useState([]);
  const [venues, setVenues] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [summary, setSummary] = useState([]);

  const [eventForm, setEventForm] = useState({ title: '', description: '', type: 'movie', genre: '', poster_url: '' });
  const [showForm, setShowForm] = useState({ venue_id: '', show_date: '', show_time: '', hold_ttl_seconds: 600 });
  const [venueDetail, setVenueDetail] = useState(null);
  const [pricing, setPricing] = useState({}); // category_id -> price
  const [msg, setMsg] = useState('');

  async function loadEvents() {
    const { data } = await client.get('/events/mine');
    setEvents(data);
  }
  async function loadVenues() {
    const { data } = await client.get('/venues');
    setVenues(data);
  }
  useEffect(() => { loadEvents(); loadVenues(); }, []);

  async function handleCreateEvent(e) {
    e.preventDefault();
    await client.post('/events', eventForm);
    setEventForm({ title: '', description: '', type: 'movie', genre: '', poster_url: '' });
    setMsg('Event created.');
    loadEvents();
  }

  async function handleVenueSelect(venueId) {
    setShowForm({ ...showForm, venue_id: venueId });
    if (!venueId) { setVenueDetail(null); return; }
    const { data } = await client.get(`/venues/${venueId}`);
    setVenueDetail(data);
    const initialPricing = {};
    data.categories.forEach(c => { initialPricing[c.id] = ''; });
    setPricing(initialPricing);
  }

  async function handleCreateShow(e) {
    e.preventDefault();
    if (!selectedEvent) return;
    const pricingArr = Object.entries(pricing).map(([category_id, price]) => ({ category_id: Number(category_id), price: Number(price) }));
    await client.post(`/events/${selectedEvent.id}/shows`, { ...showForm, pricing: pricingArr });
    setMsg('Show scheduled.');
    setShowForm({ venue_id: '', show_date: '', show_time: '', hold_ttl_seconds: 600 });
    setVenueDetail(null);
  }

  async function loadSummary(event) {
    setSelectedEvent(event);
    const { data } = await client.get(`/events/${event.id}/summary`);
    setSummary(data);
  }

  return (
    <div className="container" style={{ paddingTop: 24, paddingBottom: 60 }}>
      <h1>Organiser dashboard</h1>
      {msg && <p className="muted">{msg}</p>}

      <div className="grid grid-2">
        <div className="card">
          <h3>Create event listing</h3>
          <form onSubmit={handleCreateEvent}>
            <label>Title</label>
            <input value={eventForm.title} onChange={e => setEventForm({ ...eventForm, title: e.target.value })} required />
            <label>Type</label>
            <select value={eventForm.type} onChange={e => setEventForm({ ...eventForm, type: e.target.value })}>
              <option value="movie">Movie</option>
              <option value="concert">Concert</option>
            </select>
            <label>Genre</label>
            <input value={eventForm.genre} onChange={e => setEventForm({ ...eventForm, genre: e.target.value })} />
            <label>Poster URL</label>
            <input value={eventForm.poster_url} onChange={e => setEventForm({ ...eventForm, poster_url: e.target.value })} />
            <label>Description</label>
            <textarea rows={3} value={eventForm.description} onChange={e => setEventForm({ ...eventForm, description: e.target.value })} />
            <button className="btn" type="submit">Create event</button>
          </form>
        </div>

        <div className="card">
          <h3>Schedule a show</h3>
          <label>Event</label>
          <select value={selectedEvent?.id || ''} onChange={e => setSelectedEvent(events.find(ev => ev.id === Number(e.target.value)))}>
            <option value="">Select event...</option>
            {events.map(ev => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
          </select>

          {selectedEvent && (
            <form onSubmit={handleCreateShow}>
              <label>Venue</label>
              <select value={showForm.venue_id} onChange={e => handleVenueSelect(e.target.value)} required>
                <option value="">Select venue...</option>
                {venues.map(v => <option key={v.id} value={v.id}>{v.name} — {v.city}</option>)}
              </select>
              <label>Date</label>
              <input type="date" value={showForm.show_date} onChange={e => setShowForm({ ...showForm, show_date: e.target.value })} required />
              <label>Time</label>
              <input type="time" value={showForm.show_time} onChange={e => setShowForm({ ...showForm, show_time: e.target.value })} required />
              <label>Seat hold TTL (seconds)</label>
              <input type="number" value={showForm.hold_ttl_seconds} onChange={e => setShowForm({ ...showForm, hold_ttl_seconds: e.target.value })} />

              {venueDetail && venueDetail.categories.map(c => (
                <div key={c.id}>
                  <label>{c.name} price ($)</label>
                  <input type="number" step="0.01" value={pricing[c.id] || ''} onChange={e => setPricing({ ...pricing, [c.id]: e.target.value })} required />
                </div>
              ))}

              <button className="btn" type="submit" disabled={!venueDetail}>Schedule show</button>
            </form>
          )}
        </div>
      </div>

      <h3 style={{ marginTop: 32 }}>Your events — revenue summary</h3>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        {events.map(ev => (
          <button key={ev.id} className="btn-outline" onClick={() => loadSummary(ev)}>{ev.title}</button>
        ))}
      </div>
      {selectedEvent && (
        <div className="card">
          <h4>{selectedEvent.title}</h4>
          <table>
            <thead><tr><th>Venue</th><th>Date</th><th>Bookings</th><th>Seats sold</th><th>Revenue</th></tr></thead>
            <tbody>
              {summary.map(row => (
                <tr key={row.show_id}>
                  <td>{row.venue_name}</td>
                  <td>{row.show_date} {String(row.show_time).slice(0,5)}</td>
                  <td>{row.confirmed_bookings}</td>
                  <td>{row.seats_sold} / {row.total_seats}</td>
                  <td>${Number(row.revenue).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
