import mongoose from 'mongoose';

const fyersTokenSchema = new mongoose.Schema(
  {
    accessToken: String,
    refreshToken: String,
    expiresAt: Date,
    profile: mongoose.Schema.Types.Mixed
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    fyers: fyersTokenSchema
  },
  { timestamps: true }
);

export const User = mongoose.model('User', userSchema);
