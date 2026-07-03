let io;

function init(server, corsOrigin) {
  const { Server } = require('socket.io');
  io = new Server(server, { cors: { origin: corsOrigin, credentials: true } });

  io.on('connection', (socket) => {
    // Clients join a room per show so seat-map updates only reach relevant viewers.
    socket.on('join-show', (showId) => socket.join(`show:${showId}`));
    socket.on('leave-show', (showId) => socket.leave(`show:${showId}`));
  });

  return io;
}

// Broadcast a partial seat map update, e.g:
// { seats: [{ id, status, held_by, hold_expires_at }] }
function broadcastSeatUpdate(showId, seats) {
  if (!io) return;
  io.to(`show:${showId}`).emit('seat-update', { showId, seats });
}

function broadcastWaitlistUpdate(showId, payload) {
  if (!io) return;
  io.to(`show:${showId}`).emit('waitlist-update', { showId, ...payload });
}

module.exports = { init, broadcastSeatUpdate, broadcastWaitlistUpdate };
