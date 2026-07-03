const router = require('express').Router();
const seats = require('../controllers/seatController');
const { authenticate } = require('../middleware/auth');

router.get('/shows/:showId/seats', seats.getSeatMap);
router.post('/shows/:showId/hold', authenticate, seats.holdSeats);
router.post('/shows/:showId/release', authenticate, seats.releaseSeats);

module.exports = router;
