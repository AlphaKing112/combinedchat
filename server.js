require('dotenv').config();

const express = require('express');
const compression = require('compression');
const { createServer } = require('http');
const { Server } = require('socket.io');

const PollManager = require('./services/polls');
const createProxyRouter = require('./routes/proxy');
const createTwitchRouter = require('./routes/twitch');
const createKickRouter = require('./routes/kick');
const createEmotesRouter = require('./routes/emotes');
const registerChatSockets = require('./sockets/chat');

// Prevent unhandled errors from crashing the server process
process.on('uncaughtException', (err) => {
    console.error('[Global] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('[Global] Unhandled Rejection at:', promise, 'reason:', reason);
});

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

const httpServer = createServer(app);

const io = new Server(httpServer, {
    cors: {
        origin: '*'
    }
});

// Enable gzip/brotli compression for static assets and JSON responses
app.use(compression());

// Handle favicon, health check & Cloudflare RUM beacon requests cleanly
app.get('/health', (_req, res) => res.status(200).json({ ok: true, uptime: Math.round(process.uptime()) }));
app.get('/favicon.ico', (_req, res) => res.status(204).end());
app.all('/cdn-cgi/*', (_req, res) => res.status(204).end());

// Support JSON and URL-encoded bodies
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Initialize proxy router and prevent Split View iframes from loading CombinedChat on "/" redirects
const proxyRouter = createProxyRouter();
app.use(proxyRouter.iframeGuard);

// Serve static frontend files
app.use(express.static('public', {
    maxAge: '1h',
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else if (filePath.endsWith('.css')) {
            res.setHeader('Content-Type', 'text/css; charset=utf-8');
        }
    }
}));

// Mount modular route handlers (proxyRouter last so its iframe SPA fallback never shadows API routes)
app.use(createEmotesRouter());
app.use(createTwitchRouter(io));
app.use(createKickRouter(io));
app.use(proxyRouter);

// Global Express error handler so unexpected route exceptions always appear cleanly in server logs
app.use((err, req, res, _next) => {
    console.error(`[Server] Unhandled error on ${req.method} ${req.path}:`, err.message);
    if (!res.headersSent) {
        res.status(err.statusCode || 500).json({ error: 'Internal Server Error', message: err.message });
    }
});

// Initialize poll manager and shared Socket.IO channel rooms
const pollManager = new PollManager(io);
const cleanupAllRooms = registerChatSockets(io, pollManager);

// Start HTTP listener
const port = process.env.PORT || 8081;
httpServer.listen(port, () => {
    console.info(`Server running! Please visit http://localhost:${port}`);
});

// Graceful shutdown
function shutdown(signal) {
    console.info(`[Server] Received ${signal}, shutting down cleanly...`);
    pollManager.cleanup();
    cleanupAllRooms();
    io.close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
