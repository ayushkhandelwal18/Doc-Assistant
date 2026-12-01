import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { getCurrentUser, login, logout } from '../controllers/auth.controller.js';
import { loginSchema } from '../utils/schemas.js';

const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: 'Too many login attempts. Please try again later.' });
  },
});

authRouter.post('/login', loginLimiter, validate(loginSchema), login);
authRouter.get('/me', authenticate, getCurrentUser);
authRouter.post('/logout', logout);

export default authRouter;
