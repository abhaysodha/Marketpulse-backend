import dotenv from 'dotenv';

dotenv.config();

export const env = {
  port: process.env.PORT || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  mongoUri: process.env.MONGODB_URI || '',
  jwtSecret: process.env.JWT_SECRET || 'dev-marketpulse-secret-change-me',
  fyersAppId: process.env.FYERS_APP_ID || '',
  fyersSecretId: process.env.FYERS_SECRET_ID || '',
  fyersRedirectUri:
    process.env.FYERS_REDIRECT_URI || 'http://127.0.0.1:5000/api/fyers/callback',
  fyersLogDir: process.env.FYERS_LOG_DIR || './logs/fyers',
  fyersWebsocketEnabled: process.env.FYERS_WEBSOCKET_ENABLED === 'true',
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  mailFrom: process.env.MAIL_FROM || 'abhaysodha159@gmail.com',
  alertAdminEmail: process.env.ALERT_ADMIN_EMAIL || 'abhaysodha159@gmail.com'
};
