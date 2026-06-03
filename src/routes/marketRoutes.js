import express from 'express';
import { auth } from '../middleware/auth.js';
import { Alert } from '../models/Alert.js';
import { PaperTrade } from '../models/PaperTrade.js';
import { User } from '../models/User.js';
import { Watchlist } from '../models/Watchlist.js';
import { WatchlistItem } from '../models/WatchlistItem.js';
import { getHistory, getOptionChain, getQuotes, isFyersExpiredError, isFyersTokenValid } from '../services/fyersService.js';
import { evaluateAlertsForTick, isAlertMet } from '../services/alertService.js';
import { findSymbol, searchSymbols } from '../services/symbolService.js';
import { sendAlertEmail } from '../services/mailService.js';

export const marketRouter = express.Router();

marketRouter.use(auth);
let watchlistIndexCleanupStarted = false;

async function getLiveMarketSession(req, res, action = 'load live market data') {
  if (isFyersTokenValid(req.user.fyers)) {
    return { accessToken: req.user.fyers.accessToken, ownerId: req.user._id };
  }
  if (req.user.fyers?.accessToken) {
    await User.findByIdAndUpdate(req.user._id, { $unset: { fyers: 1 } });
  }

  const sharedUser = await User.findOne({
    _id: { $ne: req.user._id },
    'fyers.accessToken': { $exists: true },
    'fyers.expiresAt': { $gt: new Date(Date.now() + 60_000) }
  }).select('fyers.accessToken fyers.expiresAt').lean();

  if (isFyersTokenValid(sharedUser?.fyers)) {
    return { accessToken: sharedUser.fyers.accessToken, ownerId: sharedUser._id };
  }

  res.status(428).json({ message: `FYERS session expired. Reconnect FYERS to ${action}.` });
  return null;
}

async function cleanupOldWatchlistIndex() {
  if (!watchlistIndexCleanupStarted) {
    watchlistIndexCleanupStarted = true;
    WatchlistItem.collection.dropIndex('userId_1_symbol_1').catch(() => {});
  }
}

async function getWatchlistPayload(userId) {
  await cleanupOldWatchlistIndex();
  const [watchlists, items] = await Promise.all([
    Watchlist.find({ userId }).sort({ createdAt: 1 }).lean(),
    WatchlistItem.find({ userId, watchlistId: { $exists: true, $ne: null } }).sort({ createdAt: 1 }).lean()
  ]);
  return {
    activeWatchlistId: watchlists[0]?._id ? String(watchlists[0]._id) : '',
    watchlists: watchlists.map((watchlist) => ({
      ...watchlist,
      items: items.filter((item) => String(item.watchlistId) === String(watchlist._id))
    })),
    items
  };
}

marketRouter.get('/watchlist', async (req, res) => {
  res.json(await getWatchlistPayload(req.user._id));
});

marketRouter.post('/watchlists', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ message: 'Watchlist name is required' });
  try {
    await cleanupOldWatchlistIndex();
    const watchlist = await Watchlist.create({ userId: req.user._id, name });
    res.status(201).json({ watchlist });
  } catch (error) {
    res.status(error.code === 11000 ? 409 : 500).json({
      message: error.code === 11000 ? 'Watchlist name already exists' : 'Unable to create watchlist'
    });
  }
});

marketRouter.patch('/watchlists/:id', async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ message: 'Watchlist name is required' });
  try {
    const watchlist = await Watchlist.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { name },
      { new: true }
    );
    if (!watchlist) return res.status(404).json({ message: 'Watchlist not found' });
    res.json({ watchlist });
  } catch (error) {
    res.status(error.code === 11000 ? 409 : 500).json({
      message: error.code === 11000 ? 'Watchlist name already exists' : 'Unable to rename watchlist'
    });
  }
});

marketRouter.delete('/watchlists/:id', async (req, res) => {
  const watchlist = await Watchlist.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
  if (!watchlist) return res.status(404).json({ message: 'Watchlist not found' });
  await WatchlistItem.deleteMany({ userId: req.user._id, watchlistId: watchlist._id });
  res.json({ ok: true });
});

marketRouter.get('/symbols/search', async (req, res) => {
  try {
    const symbols = await searchSymbols(req.query.q, Number(req.query.limit || 8));
    res.json({ symbols });
  } catch (error) {
    res.status(502).json({ message: error.message || 'Symbol search failed' });
  }
});

marketRouter.post('/watchlist', async (req, res) => {
  const symbol = String(req.body.symbol || '').toUpperCase().trim();
  if (!symbol) return res.status(400).json({ message: 'Symbol is required' });
  const watchlistId = req.body.watchlistId;
  if (!watchlistId) return res.status(400).json({ message: 'Create or select a watchlist first' });
  const watchlist = await Watchlist.findOne({ _id: watchlistId, userId: req.user._id });
  if (!watchlist) return res.status(404).json({ message: 'Watchlist not found' });
  const found = await findSymbol(symbol);
  if (!found && !symbol.includes('-INDEX')) {
    return res.status(400).json({ message: 'Select a valid FYERS symbol from suggestions' });
  }
  const item = await WatchlistItem.findOneAndUpdate(
    { userId: req.user._id, watchlistId: watchlist._id, symbol },
    {
      userId: req.user._id,
      watchlistId: watchlist._id,
      symbol,
      name: req.body.name || found?.name || found?.shortName,
      exchange: req.body.exchange || found?.exchange || 'NSE'
    },
    { upsert: true, new: true }
  );
  res.status(201).json({ item });
});

marketRouter.delete('/watchlist/:symbol', async (req, res) => {
  const query = {
    userId: req.user._id,
    symbol: req.params.symbol.toUpperCase()
  };
  if (req.query.watchlistId) query.watchlistId = req.query.watchlistId;
  await WatchlistItem.deleteOne(query);
  res.json({ ok: true });
});

marketRouter.get('/quotes', async (req, res) => {
  const marketSession = await getLiveMarketSession(req, res, 'load live quotes');
  if (!marketSession) return;
  const symbols = String(req.query.symbols || '')
    .split(',')
    .map((symbol) => symbol.trim())
    .filter(Boolean);
  try {
    const quotes = await getQuotes(marketSession.accessToken, symbols);
    for (const tick of quotes.map((quote) => normalizeQuoteForAlert(quote)).filter(Boolean)) {
      await evaluateAlertsForTick(req.app.get('io'), tick);
    }
    res.json({ quotes });
  } catch (error) {
    if (isFyersExpiredError(error)) {
      await User.findByIdAndUpdate(marketSession.ownerId, { $unset: { fyers: 1 } });
      return res.status(428).json({ message: 'FYERS session expired. Reconnect FYERS to load live quotes.' });
    }
    res.status(502).json({ message: error.message || 'FYERS quotes request failed' });
  }
});

marketRouter.get('/history/:symbol', async (req, res) => {
  const marketSession = await getLiveMarketSession(req, res, 'load chart data');
  if (!marketSession) return;
  try {
    const candles = await getHistory(marketSession.accessToken, req.params.symbol, req.query.res || '5');
    res.json({ candles });
  } catch (error) {
    if (isFyersExpiredError(error)) {
      await User.findByIdAndUpdate(marketSession.ownerId, { $unset: { fyers: 1 } });
      return res.status(428).json({ message: 'FYERS session expired. Reconnect FYERS to load chart data.' });
    }
    res.status(502).json({ message: error.message || 'FYERS history request failed' });
  }
});

marketRouter.get('/option-chain/:symbol', async (req, res) => {
  const marketSession = await getLiveMarketSession(req, res, 'load option chain');
  if (!marketSession) return;
  try {
    const chain = await getOptionChain(marketSession.accessToken, req.params.symbol);
    res.json({ chain });
  } catch (error) {
    if (isFyersExpiredError(error)) {
      await User.findByIdAndUpdate(marketSession.ownerId, { $unset: { fyers: 1 } });
      return res.status(428).json({ message: 'FYERS session expired. Reconnect FYERS to load option chain.' });
    }
    res.status(502).json({ message: error.message || 'FYERS option-chain request failed' });
  }
});

marketRouter.get('/alerts', async (req, res) => {
  const alerts = await Alert.find({ userId: req.user._id }).sort({ createdAt: -1 });
  res.json({ alerts });
});

marketRouter.post('/alerts', async (req, res) => {
  const symbol = String(req.body.symbol || '').toUpperCase().trim();
  const target = Number(req.body.target);
  if (!symbol || !['above', 'below'].includes(req.body.side) || !Number.isFinite(target)) {
    return res.status(400).json({ message: 'Valid symbol, side and target are required' });
  }
  const found = await findSymbol(symbol);
  if (!found && !symbol.includes('-INDEX')) {
    return res.status(400).json({ message: 'Select a valid FYERS symbol from suggestions' });
  }
  const marketSession = await getLiveMarketSession(req, res, 'create alerts');
  if (!marketSession) return;

  try {
    const quotes = await getQuotes(marketSession.accessToken, [symbol]);
    const tick = normalizeQuoteForAlert(quotes[0]);
    if (!tick?.ltp) {
      return res.status(400).json({ message: 'Could not read live LTP for this symbol' });
    }

    const alreadyMet = isAlertMet({ side: req.body.side, target }, tick.ltp);
    const alert = await Alert.create({
      userId: req.user._id,
      symbol,
      side: req.body.side,
      target,
      active: !alreadyMet,
      triggeredAt: alreadyMet ? new Date() : undefined
    });

    if (alreadyMet) {
      await sendAlertEmail({ user: req.user, alert, tick }).then((info) =>
        Alert.updateOne(
          { _id: alert._id },
          {
            emailStatus: 'sent',
            emailMessageId: info.messageId,
            emailSentAt: new Date()
          }
        )
      ).catch((error) => {
        console.error('Failed to send immediate alert email', error);
        return Alert.updateOne(
          { _id: alert._id },
          { emailStatus: 'failed', emailError: error.message || String(error) }
        );
      });
    }

    const savedAlert = await Alert.findById(alert._id);
    res.status(201).json({
      alert: savedAlert || alert,
      currentLtp: tick.ltp,
      alreadyMet
    });
  } catch (error) {
    if (isFyersExpiredError(error)) {
      await User.findByIdAndUpdate(marketSession.ownerId, { $unset: { fyers: 1 } });
      return res.status(428).json({ message: 'FYERS session expired. Reconnect FYERS to create alerts.' });
    }
    res.status(502).json({ message: error.message || 'Could not create alert from live quote' });
  }
});

marketRouter.patch('/alerts/:id', async (req, res) => {
  const alert = await Alert.findOneAndUpdate(
    { _id: req.params.id, userId: req.user._id },
    req.body,
    { new: true }
  );
  res.json({ alert });
});

marketRouter.delete('/alerts/:id', async (req, res) => {
  const alert = await Alert.findOne({ _id: req.params.id, userId: req.user._id });
  if (!alert) return res.status(404).json({ message: 'Alert not found' });
  if (!alert.active) return res.status(400).json({ message: 'Completed alerts cannot be deleted' });
  await Alert.deleteOne({ _id: alert._id });
  res.json({ ok: true });
});

marketRouter.get('/paper-trades', async (req, res) => {
  const trades = await PaperTrade.find({ userId: req.user._id }).sort({ createdAt: -1 });
  res.json({ trades });
});

marketRouter.post('/paper-trades', async (req, res) => {
  const symbol = String(req.body.symbol || '').toUpperCase().trim();
  const quantity = Number(req.body.quantity);
  const price = Number(req.body.price);
  if (!symbol || !['BUY', 'SELL'].includes(req.body.side) || !Number.isFinite(quantity) || !Number.isFinite(price) || quantity < 1 || price < 0) {
    return res.status(400).json({ message: 'Valid symbol, side, quantity and price are required' });
  }
  const trade = await PaperTrade.create({
    userId: req.user._id,
    symbol,
    side: req.body.side,
    quantity,
    price
  });
  res.status(201).json({ trade });
});

marketRouter.patch('/paper-trades/:id/close', async (req, res) => {
  const closedPrice = Number(req.body.closedPrice);
  if (!Number.isFinite(closedPrice)) {
    return res.status(400).json({ message: 'Valid close price is required' });
  }
  const trade = await PaperTrade.findOneAndUpdate(
    { _id: req.params.id, userId: req.user._id },
    { status: 'CLOSED', closedPrice, closedAt: new Date() },
    { new: true }
  );
  res.json({ trade });
});

function normalizeQuoteForAlert(row) {
  const symbol = row?.n || row?.symbol || row?.s;
  const values = row?.v || row;
  const ltp = Number(values?.lp ?? values?.ltp ?? values?.last_price);
  if (!symbol || !Number.isFinite(ltp)) return null;
  return { symbol, ltp, ts: Date.now() };
}
