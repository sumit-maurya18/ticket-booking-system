const router = require('express').Router();
const events = require('../controllers/eventController');
const { authenticate, requireRole } = require('../middleware/auth');

router.get('/', events.listEvents);
router.get('/mine', authenticate, requireRole('organiser', 'admin'), events.myEvents);
router.get('/:id', events.getEvent);
router.get('/:id/summary', authenticate, requireRole('organiser', 'admin'), events.eventSummary);
router.post('/', authenticate, requireRole('organiser', 'admin'), events.createEvent);
router.post('/:eventId/shows', authenticate, requireRole('organiser', 'admin'), events.createShow);
router.get('/shows/:showId', events.getShow);

module.exports = router;
