const router = require('express').Router();
const bookings = require('../controllers/bookingController');
const { authenticate } = require('../middleware/auth');

router.post('/', authenticate, bookings.createBooking);
router.get('/mine', authenticate, bookings.myBookings);
router.get('/:id', authenticate, bookings.getBooking);
router.post('/:id/cancel', authenticate, bookings.cancelBooking);

module.exports = router;
