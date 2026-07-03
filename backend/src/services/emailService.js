const nodemailer = require('nodemailer');

let transporter;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    });
  }
  return transporter;
}

async function sendMail({ to, subject, html, attachments }) {
  try {
    const info = await getTransporter().sendMail({
      from: process.env.EMAIL_FROM,
      to,
      subject,
      html,
      attachments,
    });
    console.log(`✉️  Email sent to ${to}: ${subject} (messageId=${info.messageId})`);
    return info;
  } catch (err) {
    // Email delivery must never crash the booking flow — log and continue.
    console.error(`Failed to send email to ${to}:`, err.message);
    return null;
  }
}

async function sendBookingConfirmation({ to, name, booking, show, event, seats, qrDataUrl }) {
  const seatList = seats.map(s => `${s.row_label}${s.seat_number} (${s.category_name})`).join(', ');
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto;">
      <h2 style="color:#4f46e5;">Booking Confirmed 🎟️</h2>
      <p>Hi ${name},</p>
      <p>Your booking for <strong>${event.title}</strong> is confirmed.</p>
      <table style="width:100%; border-collapse: collapse; margin: 16px 0;">
        <tr><td style="padding:4px 0;color:#666;">Reference</td><td><strong>${booking.booking_reference}</strong></td></tr>
        <tr><td style="padding:4px 0;color:#666;">Venue</td><td>${show.venue_name}</td></tr>
        <tr><td style="padding:4px 0;color:#666;">Date / Time</td><td>${show.show_date} at ${show.show_time}</td></tr>
        <tr><td style="padding:4px 0;color:#666;">Seats</td><td>${seatList}</td></tr>
        <tr><td style="padding:4px 0;color:#666;">Total Paid</td><td>$${booking.total_amount}</td></tr>
      </table>
      <p>Show the QR code below at the entrance:</p>
      <img src="cid:ticketqr" alt="QR ticket" style="width:200px;height:200px;" />
      <p style="color:#888; font-size:12px; margin-top:24px;">This ticket is uniquely tied to booking reference ${booking.booking_reference}. Do not share it.</p>
    </div>`;

  return sendMail({
    to,
    subject: `Your ticket for ${event.title} — ${booking.booking_reference}`,
    html,
    attachments: [
      {
        filename: 'ticket-qr.png',
        content: qrDataUrl.split(',')[1],
        encoding: 'base64',
        cid: 'ticketqr',
      },
    ],
  });
}

async function sendWaitlistOffer({ to, name, event, show, category, offerLink, ttlMinutes }) {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto;">
      <h2 style="color:#4f46e5;">A seat opened up! 🎉</h2>
      <p>Hi ${name},</p>
      <p>A <strong>${category}</strong> seat for <strong>${event.title}</strong>
      (${show.show_date} at ${show.show_time}) is now available for you, since a seat was
      cancelled and you were next on the waitlist.</p>
      <p>
        <a href="${offerLink}" style="background:#4f46e5;color:#fff;padding:10px 18px;
        border-radius:6px;text-decoration:none;display:inline-block;">Complete your booking</a>
      </p>
      <p>This offer expires in <strong>${ttlMinutes} minutes</strong>. If you don't complete
      the booking in time, the seat will be offered to the next person in line.</p>
    </div>`;

  return sendMail({ to, subject: `Seat available: ${event.title} — act within ${ttlMinutes} min`, html });
}

module.exports = { sendMail, sendBookingConfirmation, sendWaitlistOffer };
