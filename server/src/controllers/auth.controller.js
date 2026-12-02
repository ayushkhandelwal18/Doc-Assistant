import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { authenticateUser } from '../services/auth.service.js';

function sessionCookieOptions() {
  const isCrossSite = config.cookieSameSite === 'none';
  return {
    httpOnly: true,
    secure: config.nodeEnv === 'production' || isCrossSite,
    sameSite: config.cookieSameSite,
    path: '/api',
  };
}

export async function login(request, response) {
  const user = await authenticateUser(request.body.email, request.body.password);
  const token = jwt.sign({}, config.jwtSecret, {
    algorithm: 'HS256',
    subject: user.id,
    audience: 'infradocs-client',
    issuer: 'infradocs-api',
    expiresIn: config.jwtExpiresInSeconds,
  });

  response
    .cookie(config.jwtCookieName, token, {
      ...sessionCookieOptions(),
      maxAge: config.jwtExpiresInSeconds * 1000,
    })
    .status(200)
    .json({ user });
}

export function getCurrentUser(request, response) {
  response.status(200).json({ user: request.user });
}

export function logout(_request, response) {
  response.clearCookie(config.jwtCookieName, sessionCookieOptions());
  response.status(204).end();
}
