import { fyersModel, fyersDataSocket } from 'fyers-api-v3';
import { env } from '../config/env.js';

function createFyers(accessToken) {
  const fyers = new fyersModel({ path: env.fyersLogDir, enableLogging: false });
  fyers.setAppId(env.fyersAppId);
  fyers.setRedirectUrl(env.fyersRedirectUri);
  if (accessToken) fyers.setAccessToken(accessToken);
  return fyers;
}

export function decodeFyersExpiry(accessToken) {
  try {
    const [, payload] = String(accessToken || '').split('.');
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(Buffer.from(normalized, 'base64').toString('utf8'));
    return parsed.exp ? new Date(Number(parsed.exp) * 1000) : null;
  } catch {
    return null;
  }
}

export function isFyersTokenValid(fyers) {
  if (!fyers?.accessToken) return false;
  const expiresAt = fyers.expiresAt || decodeFyersExpiry(fyers.accessToken);
  if (!expiresAt) return true;
  return new Date(expiresAt).getTime() > Date.now() + 60_000;
}

export function isFyersExpiredError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  return message.includes('expired token') || message.includes('jwt') || message.includes('token');
}

export function getFyersAuthUrl() {
  return createFyers().generateAuthCode();
}

export async function exchangeAuthCode(authCode) {
  const fyers = createFyers();
  const response = await fyers.generate_access_token({
    client_id: env.fyersAppId,
    secret_key: env.fyersSecretId,
    auth_code: authCode
  });

  if (response?.s !== 'ok') {
    throw new Error(response?.message || 'FYERS token exchange failed');
  }

  fyers.setAccessToken(response.access_token);
  const profile = await fyers.get_profile().catch(() => null);
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    expiresAt: decodeFyersExpiry(response.access_token) || (response.expires_in
      ? new Date(Date.now() + Number(response.expires_in) * 1000)
      : null),
    profile
  };
}

export async function getQuotes(accessToken, symbols) {
  if (!symbols.length) return [];
  const fyers = createFyers(accessToken);
  const response = await fyers.getQuotes(symbols);
  return response?.d || response?.data || [];
}

export async function getHistory(accessToken, symbol, resolution = '5') {
  const now = Math.floor(Date.now() / 1000);
  const lookbackSeconds = {
    '1': 60 * 60 * 24,
    '3': 60 * 60 * 24 * 2,
    '5': 60 * 60 * 24 * 5,
    '15': 60 * 60 * 24 * 12,
    '30': 60 * 60 * 24 * 20,
    '60': 60 * 60 * 24 * 45,
    D: 60 * 60 * 24 * 365,
    W: 60 * 60 * 24 * 365 * 4,
    M: 60 * 60 * 24 * 365 * 8
  };
  const rangeFrom = now - (lookbackSeconds[resolution] || lookbackSeconds['5']);
  const fyers = createFyers(accessToken);
  const response = await fyers.getHistory({
    symbol,
    resolution,
    date_format: '0',
    range_from: String(rangeFrom),
    range_to: String(now),
    cont_flag: '1'
  });
  return response?.candles || [];
}

export async function getOptionChain(accessToken, symbol) {
  const fyers = createFyers(accessToken);
  return fyers.getOptionChain({ symbol, strikecount: 20, greeks: 1 });
}

export function startFyersDataSocket({ accessToken, symbols, onMessage, onError, onClose }) {
  if (!accessToken || !symbols.length) return null;

  const socket = fyersDataSocket.getInstance(
    `${env.fyersAppId}:${accessToken}`,
    env.fyersLogDir,
    false
  );

  socket.on('connect', () => {
    socket.subscribe(symbols);
    socket.mode(socket.FullMode);
  });
  socket.on('message', onMessage);
  socket.on('error', onError);
  socket.on('close', onClose);
  if (typeof socket.autoReconnect === 'function') {
    socket.autoReconnect(8);
  }
  socket.connect();
  return socket;
}
