import mongoose from 'mongoose';

const alertSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    symbol: { type: String, required: true, uppercase: true, trim: true },
    side: { type: String, enum: ['above', 'below'], required: true },
    target: { type: Number, required: true },
    active: { type: Boolean, default: true },
    triggeredAt: Date,
    emailStatus: { type: String, enum: ['pending', 'sent', 'failed'], default: 'pending' },
    emailMessageId: String,
    emailError: String,
    emailSentAt: Date
  },
  { timestamps: true }
);

export const Alert = mongoose.model('Alert', alertSchema);
