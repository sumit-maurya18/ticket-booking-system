import { Routes, Route } from 'react-router-dom';
import Navbar from './components/Navbar';
import ProtectedRoute from './components/ProtectedRoute';
import EventList from './pages/EventList';
import EventDetail from './pages/EventDetail';
import ShowSeatMap from './pages/ShowSeatMap';
import Login from './pages/Login';
import Register from './pages/Register';
import BookingHistory from './pages/BookingHistory';
import OrganiserDashboard from './pages/OrganiserDashboard';
import AdminVenues from './pages/AdminVenues';
import WaitlistOffer from './pages/WaitlistOffer';

export default function App() {
  return (
    <>
      <Navbar />
      <Routes>
        <Route path="/" element={<EventList />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/events/:id" element={<EventDetail />} />
        <Route path="/shows/:showId" element={<ShowSeatMap />} />
        <Route path="/waitlist/offer/:token" element={<WaitlistOffer />} />
        <Route
          path="/my-bookings"
          element={<ProtectedRoute roles={['customer']}><BookingHistory /></ProtectedRoute>}
        />
        <Route
          path="/organiser"
          element={<ProtectedRoute roles={['organiser', 'admin']}><OrganiserDashboard /></ProtectedRoute>}
        />
        <Route
          path="/admin/venues"
          element={<ProtectedRoute roles={['admin']}><AdminVenues /></ProtectedRoute>}
        />
      </Routes>
    </>
  );
}
