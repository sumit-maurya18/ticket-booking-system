const cron = require('node-cron');
const seatService = require('../services/seatService');
const waitlistService = require('../services/waitlistService');

/**
 * Two independent sweepers back up the TTL mechanism:
 *  - HOLD_EXPIRY_CRON releases seats whose checkout hold has expired
 *    (customer abandoned checkout).
 *  - WAITLIST_EXPIRY_CRON releases seats whose waitlist offer expired
 *    (customer didn't complete booking in time) and cascades the offer
 *    to the next person in the queue.
 *
 * Both are idempotent and safe to run concurrently with normal request
 * traffic because they use the same row-locked UPDATE ... WHERE pattern
 * as the request-driven code paths.
 */
function startExpiryJobs() {
  const holdCron = process.env.HOLD_EXPIRY_CRON || '*/10 * * * * *';
  const waitlistCron = process.env.WAITLIST_EXPIRY_CRON || '*/15 * * * * *';

  cron.schedule(holdCron, async () => {
    try {
      const count = await seatService.expireStaleHolds();
      if (count > 0) console.log(`[cron] Released ${count} expired seat hold(s)`);
    } catch (err) {
      console.error('[cron] hold expiry sweep failed:', err.message);
    }
  });

  cron.schedule(waitlistCron, async () => {
    try {
      const count = await waitlistService.expireStaleOffers();
      if (count > 0) console.log(`[cron] Expired ${count} waitlist offer(s), cascaded to next in line`);
    } catch (err) {
      console.error('[cron] waitlist offer expiry sweep failed:', err.message);
    }
  });

  console.log(`⏱  Expiry jobs scheduled (holds: "${holdCron}", waitlist offers: "${waitlistCron}")`);
}

module.exports = { startExpiryJobs };
