import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import client from '../api/client';

export default function EventList() {
  const [events, setEvents] = useState([]);
  const [filters, setFilters] = useState({ type: '', q: '', city: '' });
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    const params = {};
    if (filters.type) params.type = filters.type;
    if (filters.q) params.q = filters.q;
    if (filters.city) params.city = filters.city;
    const { data } = await client.get('/events', { params });
    setEvents(data);
    setLoading(false);
  }

  useEffect(() => { load(); }, []); // eslint-disable-line

  function handleFilterSubmit(e) {
    e.preventDefault();
    load();
  }

  return (
    <div className="container" style={{ paddingTop: 24, paddingBottom: 40 }}>
      <h1>Browse events</h1>
      <form onSubmit={handleFilterSubmit} style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap' }}>
        <input
          placeholder="Search title..."
          style={{ maxWidth: 220, marginBottom: 0 }}
          value={filters.q}
          onChange={e => setFilters({ ...filters, q: e.target.value })}
        />
        <select style={{ maxWidth: 180, marginBottom: 0 }} value={filters.type} onChange={e => setFilters({ ...filters, type: e.target.value })}>
          <option value="">All types</option>
          <option value="movie">Movie</option>
          <option value="concert">Concert</option>
        </select>
        <input
          placeholder="City..."
          style={{ maxWidth: 180, marginBottom: 0 }}
          value={filters.city}
          onChange={e => setFilters({ ...filters, city: e.target.value })}
        />
        <button className="btn" type="submit">Filter</button>
      </form>

      {loading ? <p>Loading...</p> : (
        <div className="grid grid-3">
          {events.map(ev => (
            <Link key={ev.id} to={`/events/${ev.id}`} className="card event-card">
              <img src={ev.poster_url || 'https://picsum.photos/seed/' + ev.id + '/400/300'} alt={ev.title} />
              <span className="badge">{ev.type}</span>
              <h3 style={{ margin: '8px 0 4px' }}>{ev.title}</h3>
              <p className="muted">{ev.genre}</p>
            </Link>
          ))}
          {events.length === 0 && <p className="muted">No events match your filters.</p>}
        </div>
      )}
    </div>
  );
}
