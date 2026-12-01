import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { HttpError } from '../utils/http-error.js';
import { publicUserSelect } from '../utils/user.js';

const dummyHash = bcrypt.hash(randomBytes(32).toString('hex'), 12);

export async function authenticateUser(email, password) {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { ...publicUserSelect, passwordHash: true },
  });

  const passwordHash = user?.passwordHash ?? await dummyHash;
  const passwordMatches = await bcrypt.compare(password, passwordHash);

  if (!user || !user.isActive || !passwordMatches) {
    throw new HttpError(401, 'Invalid email or password.');
  }

  const { passwordHash: _passwordHash, ...safeUser } = user;
  return safeUser;
}
