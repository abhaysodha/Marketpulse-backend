import express from 'express';
import { env } from '../config/env.js';
import { auth } from '../middleware/auth.js';
import { User } from '../models/User.js';
import { exchangeAuthCode, getFyersAuthUrl } from '../services/fyersService.js';

export const fyersRouter = express.Router();

fyersRouter.get('/auth-url', auth, (req, res) => {
  const authUrl = new URL(getFyersAuthUrl());
  authUrl.searchParams.set('state', req.user._id.toString());
  res.json({ url: authUrl.toString(), redirectUri: env.fyersRedirectUri });
});

fyersRouter.get('/callback', async (req, res) => {
  const authCode = req.query.auth_code || req.query.code;
  const state = req.query.state;
  if (!authCode) return res.redirect(`${env.clientUrl}/settings?fyers=missing_code`);

  try {
    const tokenData = await exchangeAuthCode(authCode);
    const userId = state;
    if (!userId) return res.redirect(`${env.clientUrl}/settings?fyers=missing_state`);
    await User.findByIdAndUpdate(userId, { fyers: tokenData });
    res.redirect(`${env.clientUrl}/settings?fyers=connected`);
  } catch (error) {
    res.redirect(`${env.clientUrl}/settings?fyers=failed`);
  }
});

fyersRouter.post('/disconnect', auth, async (req, res) => {
  await User.findByIdAndUpdate(req.user._id, { $unset: { fyers: 1 } });
  res.json({ ok: true });
});
