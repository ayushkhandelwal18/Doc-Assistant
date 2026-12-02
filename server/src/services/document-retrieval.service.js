import { prisma } from '../config/prisma.js';
import { qdrantService } from './qdrant.service.js';
import { documentAccessWhere } from '../utils/document-access.js';

export async function searchAccessibleDocumentChunks(user, queryVector, {
  database = prisma,
  vectorStore = qdrantService,
  limit = 10,
} = {}) {
  const documents = await database.document.findMany({
    where: {
      ...documentAccessWhere(user),
      isEvaluationFixture: false,
      activeVersionId: { not: null },
    },
    select: { activeVersionId: true },
  });
  const activeVersionIds = [...new Set(
    documents.map(({ activeVersionId }) => activeVersionId).filter(Boolean),
  )];

  if (!activeVersionIds.length) return [];
  return vectorStore.searchActiveVersions(queryVector, activeVersionIds, limit);
}
