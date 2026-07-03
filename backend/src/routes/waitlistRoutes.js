const router = require('express').Router();
const waitlist = require('../controllers/waitlistController');
const { authenticate } = require('../middleware/auth');

router.post('/shows/:showId/join', authenticate, waitlist.join);
router.get('/shows/:showId/position', authenticate, waitlist.myPosition);
router.get('/offers/:token', authenticate, waitlist.getOffer);

module.exports = router;
