import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prisma } from '../src/config/prisma.js';

export const demoUsers = [
  { email: 'admin@gmail.com', password: 'admin123', fullName: 'InfraDocs Demo Admin', role: 'ADMIN' },
  { email: 'headoffice@gmail.com', password: 'head123', fullName: 'InfraDocs Demo Head Office', role: 'HEAD_OFFICE' },
  { email: 'engineer1@gmail.com', password: 'engineer1', fullName: 'InfraDocs Demo Engineer 1', role: 'ENGINEER', packageCode: 'PKG-01' },
  { email: 'engineer2@gmail.com', password: 'engineer2', fullName: 'InfraDocs Demo Engineer 2', role: 'ENGINEER', packageCode: 'PKG-02' },
  { email: 'engineer3@gmail.com', password: 'engineer3', fullName: 'InfraDocs Demo Engineer 3', role: 'ENGINEER', packageCode: 'PKG-03' },
];

const demoPackages = [
  { code: 'PKG-01', name: 'Package 01', description: 'Development demo package.' },
  { code: 'PKG-02', name: 'Package 02', description: 'Development demo package.' },
  { code: 'PKG-03', name: 'Package 03', description: 'Development demo package.' },
];

export async function seedDemoAccounts(database = prisma) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Development demo accounts must never be seeded in production.');
  }

  const usersWithHashes = await Promise.all(
    demoUsers.map(async (user) => ({
      ...user,
      passwordHash: await bcrypt.hash(user.password, 12),
    })),
  );

  await database.$transaction(async (transaction) => {
    const seededPackages = new Map();
    for (const packageRecord of demoPackages) {
      const savedPackage = await transaction.package.upsert({
        where: { code: packageRecord.code },
        create: packageRecord,
        update: {
          name: packageRecord.name,
          description: packageRecord.description,
        },
        select: { id: true, code: true },
      });
      seededPackages.set(savedPackage.code, savedPackage.id);
    }

    const seededUsers = new Map();

    for (const user of usersWithHashes) {
      const savedUser = await transaction.user.upsert({
        where: { email: user.email },
        create: {
          email: user.email,
          passwordHash: user.passwordHash,
          fullName: user.fullName,
          role: user.role,
          isActive: true,
          isDemoAccount: true,
        },
        update: {
          passwordHash: user.passwordHash,
          fullName: user.fullName,
          role: user.role,
          isActive: true,
          isDemoAccount: true,
        },
        select: { id: true },
      });

      seededUsers.set(user.email, savedUser.id);
    }

    for (const user of usersWithHashes.filter((entry) => entry.packageCode)) {
      const packageId = seededPackages.get(user.packageCode);
      if (!packageId) {
        throw new Error(`Missing package ${user.packageCode}`);
      }

      await transaction.userPackage.upsert({
        where: {
          userId_packageId: {
            userId: seededUsers.get(user.email),
            packageId,
          },
        },
        create: {
          userId: seededUsers.get(user.email),
          packageId,
        },
        update: {},
      });
    }
  }, { maxWait: 10_000, timeout: 25_000 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await seedDemoAccounts();
    console.log('Development demo accounts and package assignments are ready.');
  } catch (error) {
    console.error('Failed to seed development demo data.', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
