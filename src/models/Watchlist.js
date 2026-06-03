import mongoose from 'mongoose';

const watchlistSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, default: 'My Watchlist' }
  },
  { timestamps: true }
);

watchlistSchema.index({ userId: 1, name: 1 }, { unique: true });

export const Watchlist = mongoose.model('Watchlist', watchlistSchema);
