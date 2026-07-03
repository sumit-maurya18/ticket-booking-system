require('dotenv').config();
const http = require('http');
const app = require('./app');
const socketService = require('./services/socketService');
const { startExpiryJobs } = require('./jobs/expiryJobs');

const PORT = process.env.PORT || 4000;
const server = http.createServer(app);

socketService.init(server, process.env.CLIENT_URL || '*');
startExpiryJobs();

server.listen(PORT, () => {
  console.log(`🚀 Ticket booking API listening on port ${PORT}`);
});
