import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="navbar">
      <Link to="/" className="brand">🎟️ TicketBooking</Link>
      <nav>
        <Link to="/">Browse</Link>
        {user?.role === 'customer' && <Link to="/my-bookings">My Bookings</Link>}
        {(user?.role === 'organiser' || user?.role === 'admin') && <Link to="/organiser">Organiser</Link>}
        {user?.role === 'admin' && <Link to="/admin/venues">Venues</Link>}
        {user ? (
          <>
            <span className="muted">{user.name} ({user.role})</span>
            <button className="btn-outline" onClick={() => { logout(); navigate('/'); }}>Logout</button>
          </>
        ) : (
          <>
            <Link to="/login">Login</Link>
            <Link to="/register"><button className="btn">Sign up</button></Link>
          </>
        )}
      </nav>
    </div>
  );
}
