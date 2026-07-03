const router = require('express').Router();
const venue = require('../controllers/venueController');
const { authenticate, requireRole } = require('../middleware/auth');

router.get('/', venue.listVenues);
router.get('/:id', venue.getVenue);
router.post('/', authenticate, requireRole('admin'), venue.createVenue);
router.put('/:id', authenticate, requireRole('admin'), venue.updateVenue);
router.delete('/:id', authenticate, requireRole('admin'), venue.deleteVenue);

module.exports = router;
