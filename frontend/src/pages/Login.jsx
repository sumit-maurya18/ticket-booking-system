import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed');
    }
  }

  return (
    <div className="form-page card">
      <h2>Log in</h2>
      <form onSubmit={handleSubmit}>
        <label>Email</label>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
        <label>Password</label>
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} required />
        {error && <div className="error-msg">{error}</div>}
        <button className="btn" type="submit" style={{ width: '100%' }}>Log in</button>
      </form>
      <p className="muted" style={{ marginTop: 14 }}>
        No account? <Link to="/register">Register here</Link>
      </p>
      <p className="muted">Demo accounts: admin@demo.com / organiser@demo.com / customer@demo.com — password: Password123!</p>
    </div>
  );
}
