import { useEffect, useState } from 'react';
import client from '../api/client';

const emptyCategory = { name: '', color: '#6366f1' };
const emptyRow = { row: '', seats: 8, category: '' };

export default function AdminVenues() {
  const [venues, setVenues] = useState([]);
  const [form, setForm] = useState({ name: '', address: '', city: '' });
  const [categories, setCategories] = useState([{ ...emptyCategory }]);
  const [layout, setLayout] = useState([{ ...emptyRow }]);
  const [msg, setMsg] = useState('');

  async function load() {
    const { data } = await client.get('/venues');
    setVenues(data);
  }
  useEffect(() => { load(); }, []);

  function updateCategory(i, field, value) {
    const next = [...categories];
    next[i] = { ...next[i], [field]: value };
    setCategories(next);
  }
  function updateRow(i, field, value) {
    const next = [...layout];
    next[i] = { ...next[i], [field]: value };
    setLayout(next);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setMsg('');
    try {
      await client.post('/venues', {
        ...form,
        categories,
        layout: layout.map(l => ({ ...l, seats: Number(l.seats) })),
      });
      setMsg('Venue created.');
      setForm({ name: '', address: '', city: '' });
      setCategories([{ ...emptyCategory }]);
      setLayout([{ ...emptyRow }]);
      load();
    } catch (err) {
      setMsg(err.response?.data?.error || 'Failed to create venue');
    }
  }

  return (
    <div className="container" style={{ paddingTop: 24, paddingBottom: 60 }}>
      <h1>Venues (Admin)</h1>
      <div className="grid grid-2">
        <div className="card">
          <h3>Create venue</h3>
          <form onSubmit={handleSubmit}>
            <label>Name</label>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required />
            <label>Address</label>
            <input value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
            <label>City</label>
            <input value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} />

            <h4>Seat categories</h4>
            {categories.map((c, i) => (
              <div key={i} style={{ display: 'flex', gap: 8 }}>
                <input placeholder="Name e.g. Premium" value={c.name} onChange={e => updateCategory(i, 'name', e.target.value)} required />
                <input type="color" value={c.color} onChange={e => updateCategory(i, 'color', e.target.value)} style={{ width: 50 }} />
              </div>
            ))}
            <button type="button" className="btn-outline" onClick={() => setCategories([...categories, { ...emptyCategory }])}>+ Add category</button>

            <h4 style={{ marginTop: 16 }}>Seat layout (rows)</h4>
            {layout.map((l, i) => (
              <div key={i} style={{ display: 'flex', gap: 8 }}>
                <input placeholder="Row e.g. A" style={{ width: 60 }} value={l.row} onChange={e => updateRow(i, 'row', e.target.value)} required />
                <input type="number" placeholder="Seats" style={{ width: 80 }} value={l.seats} onChange={e => updateRow(i, 'seats', e.target.value)} required />
                <select value={l.category} onChange={e => updateRow(i, 'category', e.target.value)} required>
                  <option value="">Category...</option>
                  {categories.filter(c => c.name).map((c, ci) => <option key={ci} value={c.name}>{c.name}</option>)}
                </select>
              </div>
            ))}
            <button type="button" className="btn-outline" onClick={() => setLayout([...layout, { ...emptyRow }])}>+ Add row</button>

            {msg && <p className="muted" style={{ marginTop: 12 }}>{msg}</p>}
            <button className="btn" type="submit" style={{ marginTop: 16 }}>Create venue</button>
          </form>
        </div>

        <div className="card">
          <h3>Existing venues</h3>
          {venues.map(v => (
            <div key={v.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <strong>{v.name}</strong> <span className="muted">— {v.city}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
