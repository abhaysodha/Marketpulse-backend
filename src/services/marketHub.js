import { Alert } from '../models/Alert.js';
import { User } from '../models/User.js';
import { WatchlistItem } from '../models/WatchlistItem.js';
import { env } from '../config/env.js';
import { evaluateAlertsForTick } from './alertService.js';
import { isFyersExpiredError, isFyersTokenValid, startFyersDataSocket } from './fyersService.js';

const defaultSymbols = ['NSE:NIFTY50-INDEX', 'NSE:NIFTYBANK-INDEX', 'BSE:SENSEX-INDEX'];
const clients = new Map();
let fyersSocket = null;
let latestTicks = new Map();

function normalizeTick(message) {
  const symbol = message?.symbol || message?.n || message?.s;
  if (!symbol) return null;
  const ltp = Number(message?.ltp ?? message?.v?.lp ?? message?.lp ?? message?.last_price ?? 0);
  return {
    symbol,
    ltp,
    change: Number(message?.ch ?? message?.change ?? 0),
    changePercent: Number(message?.chp ?? message?.change_percent ?? 0),
    volume: Number(message?.vol_traded_today ?? message?.volume ?? 0),
    high: Number(message?.high_price ?? message?.high ?? 0),
    low: Number(message?.low_price ?? message?.low ?? 0),
    open: Number(message?.open_price ?? message?.open ?? 0),
    close: Number(message?.prev_close_price ?? message?.close ?? 0),
    ts: Date.now()
  };
}

async function userSymbols(userId) {
  const [watchlist, alerts] = await Promise.all([
    WatchlistItem.find({ userId }).lean(),
    Alert.find({ userId, active: true }).lean()
  ]);
  return [
    ...new Set([
      ...defaultSymbols,
      ...watchlist.map((item) => item.symbol),
      ...alerts.map((item) => item.symbol)
    ])
  ];
}

async function refreshFyers(io) {
  const connected = [...clients.values()].find((client) => client.accessToken);
  if (!connected) return;
  if (!isFyersTokenValid({ accessToken: connected.accessToken })) {
    io.emit('market:error', { message: 'FYERS session expired. Reconnect FYERS to resume live streaming.' });
    return;
  }

  const symbols = [...new Set((await Promise.all([...clients.keys()].map(userSymbols))).flat())];
  try {
    if (!env.fyersWebsocketEnabled) {
      io.emit('market:status', {
        connected: true,
        mode: 'polling',
        symbols,
        message: 'FYERS websocket disabled; REST live quotes are active.'
      });
      return;
    }

    if (fyersSocket?.close) {
      try {
        fyersSocket.close();
      } catch (error) {
        console.warn('Ignoring FYERS socket close error', error?.message || error);
      }
    }

    fyersSocket = startFyersDataSocket({
      accessToken: connected.accessToken,
      symbols,
      onMessage: async (message) => {
        const tick = normalizeTick(message);
        if (!tick) return;
        latestTicks.set(tick.symbol, tick);
        io.emit('market:tick', tick);
        await evaluateAlertsForTick(io, tick);
      },
      onError: (error) => {
        const message = error?.message || String(error);
        io.emit('market:error', {
          message: isFyersExpiredError(error)
            ? 'FYERS session expired. Reconnect FYERS to resume live streaming.'
            : message
        });
      },
      onClose: () => io.emit('market:status', { connected: false })
    });
    io.emit('market:status', { connected: true, mode: 'websocket', symbols });
  } catch (error) {
    io.emit('market:error', { message: error.message || 'FYERS websocket failed' });
    io.emit('market:status', {
      connected: true,
      mode: 'polling',
      symbols,
      message: 'FYERS websocket failed; REST live quotes are active.'
    });
  }
}

export function initMarketHub(io) {
  io.on('connection', (socket) => {
    socket.on('market:join', async ({ userId, accessToken }) => {
      if (!userId) return;
      const user = await User.findById(userId).select('fyers.accessToken').lean();
      socket.join(`user:${userId}`);
      const storedToken = isFyersTokenValid(user?.fyers) ? user?.fyers?.accessToken : null;
      clients.set(userId, { socketId: socket.id, accessToken: storedToken || accessToken });
      socket.emit('market:snapshot', [...latestTicks.values()]);
      await refreshFyers(io);
    });

    socket.on('market:refresh', async () => {
      await refreshFyers(io);
    });

    socket.on('disconnect', async () => {
      for (const [userId, client] of clients.entries()) {
        if (client.socketId === socket.id) clients.delete(userId);
      }
      if (clients.size === 0 && fyersSocket?.close) {
        fyersSocket.close();
        fyersSocket = null;
      }
    });
  });
}
