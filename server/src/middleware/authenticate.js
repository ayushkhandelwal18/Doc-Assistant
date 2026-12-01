import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { HttpError } from '../utils/http-error.js';
import { publicUserSelect } from '../utils/user.js';

export async function authenticate(request, _response, next) {
  const token = request.cookies?.[config.jwtCookieName];

  if (!token) {
    return next(new HttpError(401, 'Authentication required.'));
  }

  try {
    const claims = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      audience: 'infradocs-client',
      issuer: 'infradocs-api',
    });

    if (typeof claims === 'string' || typeof claims.sub !== 'string') {
      return next(new HttpError(401, 'Authentication required.'));
    }

    const user = await prisma.user.findFirst({
      where: { id: claims.sub, isActive: true },
      select: publicUserSelect,
    });

    if (!user) {
      return next(new HttpError(401, 'Authentication required.'));
    }

    request.user = user;
    return next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
      return next(new HttpError(401, 'Authentication required.'));
    }

    return next(error);
  }
}
