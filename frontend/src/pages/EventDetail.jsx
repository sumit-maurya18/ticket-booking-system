import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import client from '../api/client';

export default function EventDetail() {
  const { id } = useParams();
  const [event, setEvent] = useState(null);

  useEffect(() => {
    client.get(`/events/${id}`).then(({ data }) => setEvent(data));
  }, [id]);

  if (!event) return <div className="container" style={{ paddingTop: 24 }}>Loading...</div>;

  return (
    <div className="container" style={{ paddingTop: 24, paddingBottom: 40 }}>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
        <img
          src={event.poster_url || 'https://picsum.photos/seed/' + event.id + '/400/600'}
          alt={event.title}
          style={{ width: 260, borderRadius: 12, objectFit: 'cover' }}
        />
        <div style={{ flex: 1, minWidth: 280 }}>
          <span className="badge">{event.type}</span>
          <h1 style={{ margin: '8px 0' }}>{event.title}</h1>
          <p className="muted">{event.genre}</p>
          <p>{event.description}</p>

          <h3 style={{ marginTop: 28 }}>Upcoming shows</h3>
          {event.shows.length === 0 && <p className="muted">No upcoming shows scheduled.</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {event.shows.map(s => (
              <Link key={s.id} to={`/shows/${s.id}`} className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong>{s.venue_name}</strong> — {s.city}
                  <div className="muted">{s.show_date} at {s.show_time?.slice(0,5)}</div>
                </div>
                <button className="btn">Select seats</button>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
