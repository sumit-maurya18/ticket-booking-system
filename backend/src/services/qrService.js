const QRCode = require('qrcode');

/**
 * Encodes the booking reference (plus a light payload) into a QR code.
 * Returns a base64 data URL, stored on the booking row and also emailed
 * as an inline image attachment.
 */
async function generateBookingQR(booking) {
  const payload = JSON.stringify({
    ref: booking.booking_reference,
    showId: booking.show_id,
    bookingId: booking.id,
  });
  return QRCode.toDataURL(payload, { width: 300, margin: 1 });
}

module.exports = { generateBookingQR };
