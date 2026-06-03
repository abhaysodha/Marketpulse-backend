import { Alert } from '../models/Alert.js';
import { User } from '../models/User.js';
import { sendAlertEmail } from './mailService.js';

export function isAlertMet(alert, ltp) {
  if (!Number.isFinite(Number(ltp))) return false;
  return alert.side === 'above' ? Number(ltp) >= alert.target : Number(ltp) <= alert.target;
}

export async function evaluateAlertsForTick(io, tick) {
  if (!tick?.symbol || !Number.isFinite(Number(tick.ltp))) return [];
  const alerts = await Alert.find({ symbol: tick.symbol, active: true });
  const triggered = alerts.filter((alert) => isAlertMet(alert, tick.ltp));

  for (const alert of triggered) {
    await Alert.updateOne({ _id: alert._id }, { active: false, triggeredAt: new Date() });
    const user = await User.findById(alert.userId).select('name email').lean();
    if (user) {
      try {
        const info = await sendAlertEmail({ user, alert, tick });
        await Alert.updateOne(
          { _id: alert._id },
          {
            emailStatus: 'sent',
            emailMessageId: info.messageId,
            emailSentAt: new Date()
          }
        );
      } catch (error) {
        console.error('Failed to send alert email', error);
        await Alert.updateOne(
          { _id: alert._id },
          { emailStatus: 'failed', emailError: error.message || String(error) }
        );
      }
      io?.to(`user:${alert.userId}`).emit('alert:triggered', { alert, tick });
    }
  }

  return triggered;
}
