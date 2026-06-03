import mongoose from 'mongoose';

const watchlistItemSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    watchlistId: { type: mongoose.Schema.Types.ObjectId, ref: 'Watchlist', index: true },
    symbol: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, trim: true },
    exchange: { type: String, default: 'NSE' }
  },
  { timestamps: true }
);

watchlistItemSchema.index({ userId: 1, watchlistId: 1, symbol: 1 }, { unique: true });

export const WatchlistItem = mongoose.model('WatchlistItem', watchlistItemSchema);
