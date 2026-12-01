import { UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { HttpError } from '../utils/http-error.js';

function documentAccessWhere(user) {
  return user.role === UserRole.ENGINEER
    ? { package: { users: { some: { userId: user.id } } } }
    : {};
}

const documentSelect = {
  id: true,
  title: true,
  description: true,
  type: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  package: {
    select: { id: true, code: true, name: true },
  },
};

export async function listDocuments(request, response) {
  const documents = await prisma.document.findMany({
    where: documentAccessWhere(request.user),
    orderBy: { createdAt: 'desc' },
    select: documentSelect,
  });

  response.status(200).json({ documents });
}

export async function getDocument(request, response) {
  const document = await prisma.document.findFirst({
    where: {
      id: request.params.documentId,
      ...documentAccessWhere(request.user),
    },
    select: documentSelect,
  });

  if (!document) {
    throw new HttpError(404, 'Document not found.');
  }

  response.status(200).json({ document });
}
