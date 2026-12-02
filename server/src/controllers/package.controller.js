import { UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { HttpError } from '../utils/http-error.js';

const packageSelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
};

function packageAccessWhere(user) {
  return user.role === UserRole.ENGINEER
    ? { users: { some: { userId: user.id } } }
    : {};
}

export async function listPackages(request, response) {
  const packages = await prisma.package.findMany({
    where: packageAccessWhere(request.user),
    orderBy: { code: 'asc' },
    select: packageSelect,
  });

  response.status(200).json({ packages });
}

export async function getPackage(request, response) {
  const packageRecord = await prisma.package.findFirst({
    where: {
      id: request.params.packageId,
      ...packageAccessWhere(request.user),
    },
    select: packageSelect,
  });

  if (!packageRecord) {
    throw new HttpError(404, 'Package not found.');
  }

  response.status(200).json({ package: packageRecord });
}

export async function createPackage(request, response) {
  try {
    const packageRecord = await prisma.package.create({
      data: request.body,
      select: packageSelect,
    });

    response.status(201).json({ package: packageRecord });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'A package with this code already exists.');
    }

    throw error;
  }
}

export async function updatePackage(request, response) {
  try {
    const packageRecord = await prisma.package.update({
      where: { id: request.params.packageId },
      data: request.body,
      select: packageSelect,
    });

    response.status(200).json({ package: packageRecord });
  } catch (error) {
    if (error?.code === 'P2025') {
      throw new HttpError(404, 'Package not found.');
    }

    throw error;
  }
}
