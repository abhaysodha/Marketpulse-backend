import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import http from 'http';
import morgan from 'morgan';
import { Server } from 'socket.io';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';
import { authRouter } from './routes/authRoutes.js';
import { fyersRouter } from './routes/fyersRoutes.js';
import { marketRouter } from './routes/marketRoutes.js';
import { initMarketHub } from './services/marketHub.js';
import { warmSymbolCache } from './services/symbolService.js';

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: env.clientUrl, credentials: true }
});

app.set('io', io);
app.set('etag', false);
app.use(helmet());
app.use(cors({ origin: env.clientUrl, credentials: true }));
app.use(express.json({ limit: '1mb' }));
// app.use(morgan('dev'));
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/health', (req, res) => res.json({ ok: true, service: 'marketpulse-backend' }));
app.use('/api/auth', authRouter);
app.use('/api/fyers', fyersRouter);
app.use('/api/market', marketRouter);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ message: err.message || 'Server error' });
});

initMarketHub(io);

connectDb()
  .then(() => {
    warmSymbolCache()
      .then((count) => console.log(`Loaded ${count} FYERS symbols for search`))
      .catch((error) => console.warn('FYERS symbol warmup failed', error.message));
    server.listen(env.port, () => {
      console.log(`MarketPulse API running on http://localhost:${env.port}`);
    });
  })
  .catch((error) => {
    console.error('Failed to start server', error);
    process.exit(1);
  });
