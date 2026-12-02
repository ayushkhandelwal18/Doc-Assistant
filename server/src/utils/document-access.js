import { UserRole } from '@prisma/client';

const dummyContentPattern = /\b(dummy|sample|test[-_\s]?fixture|placeholder)\b/i;

export function isDummyOrTestDocument(document) {
  if (!document) return false;
  if (document.isEvaluationFixture) return true;
  return dummyContentPattern.test(`${document.title ?? ''} ${document.description ?? ''}`);
}

export function documentAccessWhere(user) {
  const where = { deletedAt: null };
  if (user.role !== UserRole.ENGINEER) return where;

  return {
    ...where,
    OR: [
      { isGlobal: true },
      { package: { is: { users: { some: { userId: user.id } } } } },
      { documentPackages: { some: { package: { users: { some: { userId: user.id } } } } } },
    ],
  };
}
