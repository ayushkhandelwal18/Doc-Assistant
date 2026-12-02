import bcrypt from 'bcryptjs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { prisma } from '../config/prisma.js';
import { HttpError } from '../utils/http-error.js';
import { publicUserSelect } from '../utils/user.js';

const adminUserSelect = {
  ...publicUserSelect,
  assignedPackages: {
    select: {
      package: {
        select: { id: true, code: true, name: true },
      },
    },
  },
};

export async function listUsers(_request, response) {
  const users = await prisma.user.findMany({
    orderBy: { email: 'asc' },
    select: adminUserSelect,
  });

  response.status(200).json({ users });
}

export async function createEngineer(request, response) {
  const packages = await prisma.package.findMany({
    where: { code: { in: request.body.packageCodes } },
    select: { id: true, code: true },
  });

  if (packages.length !== request.body.packageCodes.length) {
    throw new HttpError(400, 'One or more package codes are invalid.');
  }

  const passwordHash = await bcrypt.hash(request.body.password, 12);

  try {
    const user = await prisma.user.create({
      data: {
        email: request.body.email,
        fullName: request.body.fullName,
        passwordHash,
        role: 'ENGINEER',
        assignedPackages: {
          create: packages.map((packageRecord) => ({
            package: { connect: { id: packageRecord.id } },
          })),
        },
      },
      select: adminUserSelect,
    });

    response.status(201).json({ user });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'A user with this email already exists.');
    }

    throw error;
  }
}

export async function listFeedback(_request, response) {
  const feedback = await prisma.feedback.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      rating: true,
      comment: true,
      createdAt: true,
      user: {
        select: { id: true, email: true, fullName: true, role: true },
      },
      document: {
        select: {
          id: true,
          title: true,
          package: { select: { id: true, code: true, name: true } },
        },
      },
      conversation: { select: { id: true, title: true } },
      message: { select: { id: true, content: true } },
    },
  });

  response.status(200).json({ feedback });
}

export async function listEvaluationResults(_request, response) {
  const reportPath = fileURLToPath(new URL('../../evaluation/results.json', import.meta.url));
  let contents;
  try {
    contents = await readFile(reportPath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new HttpError(404, 'Evaluation results have not been generated.');
    }
    throw error;
  }

  let evaluation;
  try {
    evaluation = JSON.parse(contents);
  } catch {
    throw new HttpError(500, 'The evaluation report is invalid.');
  }
  response.status(200).json({ evaluation });
}
