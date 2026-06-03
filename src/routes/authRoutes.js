import bcrypt from 'bcryptjs';
import express from 'express';
import { auth, signToken } from '../middleware/auth.js';
import { User } from '../models/User.js';
import { isFyersTokenValid } from '../services/fyersService.js';

export const authRouter = express.Router();

authRouter.post('/signup', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 6) {
    return res.status(400).json({ message: 'Name, valid email and 6+ char password required' });
  }

  const exists = await User.exists({ email: email.toLowerCase() });
  if (exists) return res.status(409).json({ message: 'Email already registered' });

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ name, email, passwordHash });
  res.status(201).json({
    token: signToken(user),
    user: { id: user._id, name: user.name, email: user.email, fyersConnected: false }
  });
});

authRouter.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email: String(email).toLowerCase() });
  if (!user || !(await bcrypt.compare(password || '', user.passwordHash))) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  res.json({
    token: signToken(user),
    user: {
      id: user._id,
      name: user.name,
      email: user.email,
      fyersConnected: isFyersTokenValid(user.fyers)
    }
  });
});

authRouter.get('/me', auth, (req, res) => {
  res.json({
    user: {
      id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      fyersConnected: isFyersTokenValid(req.user.fyers),
      fyersProfile: req.user.fyers?.profile || null
    }
  });
});
