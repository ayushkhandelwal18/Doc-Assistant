-- CreateEnum
CREATE TYPE "DocumentJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "activeVersionId" UUID,
ADD COLUMN     "amendmentDescription" TEXT,
ADD COLUMN     "amendsDocumentId" UUID,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "documentNumber" VARCHAR(128),
ADD COLUMN     "effectiveDate" DATE,
ADD COLUMN     "isGlobal" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "issueDate" DATE,
ADD COLUMN     "targetClauseNumber" VARCHAR(100),
ALTER COLUMN "packageId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "DocumentVersion" ADD COLUMN     "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "errorMessage" TEXT,
ADD COLUMN     "processingStartedAt" TIMESTAMP(3),
ADD COLUMN     "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED';

-- CreateTable
CREATE TABLE "DocumentPackage" (
    "documentId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentPackage_pkey" PRIMARY KEY ("documentId","packageId")
);

-- Backfill the legacy one-package relationship into the new multi-package scope.
INSERT INTO "DocumentPackage" ("documentId", "packageId")
SELECT "id", "packageId"
FROM "Document"
WHERE "packageId" IS NOT NULL
ON CONFLICT ("documentId", "packageId") DO NOTHING;

-- CreateTable
CREATE TABLE "DocumentJob" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "documentVersionId" UUID NOT NULL,
    "status" "DocumentJobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "dedupeKey" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentChunk" (
    "id" UUID NOT NULL,
    "vectorId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "documentVersionId" UUID NOT NULL,
    "documentType" "DocumentType" NOT NULL,
    "documentTitle" TEXT NOT NULL,
    "packageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "chunkIndex" INTEGER NOT NULL,
    "pageStart" INTEGER NOT NULL,
    "pageEnd" INTEGER NOT NULL,
    "clauseNumber" VARCHAR(100),
    "heading" TEXT,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocumentPackage_packageId_documentId_idx" ON "DocumentPackage"("packageId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentJob_documentVersionId_key" ON "DocumentJob"("documentVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentJob_dedupeKey_key" ON "DocumentJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "DocumentJob_status_availableAt_createdAt_idx" ON "DocumentJob"("status", "availableAt", "createdAt");

-- CreateIndex
CREATE INDEX "DocumentJob_status_lockedAt_idx" ON "DocumentJob"("status", "lockedAt");

-- CreateIndex
CREATE INDEX "DocumentJob_documentId_idx" ON "DocumentJob"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChunk_vectorId_key" ON "DocumentChunk"("vectorId");

-- CreateIndex
CREATE INDEX "DocumentChunk_documentId_documentVersionId_idx" ON "DocumentChunk"("documentId", "documentVersionId");

-- CreateIndex
CREATE INDEX "DocumentChunk_documentType_idx" ON "DocumentChunk"("documentType");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChunk_documentVersionId_chunkIndex_key" ON "DocumentChunk"("documentVersionId", "chunkIndex");

-- CreateIndex
CREATE UNIQUE INDEX "Document_activeVersionId_key" ON "Document"("activeVersionId");

-- CreateIndex
CREATE INDEX "Document_isGlobal_status_idx" ON "Document"("isGlobal", "status");

-- CreateIndex
CREATE INDEX "Document_deletedAt_idx" ON "Document"("deletedAt");

-- CreateIndex
CREATE INDEX "Document_documentNumber_idx" ON "Document"("documentNumber");

-- CreateIndex
CREATE INDEX "Document_effectiveDate_idx" ON "Document"("effectiveDate");

-- CreateIndex
CREATE INDEX "Document_amendsDocumentId_idx" ON "Document"("amendsDocumentId");

-- CreateIndex
CREATE INDEX "DocumentVersion_documentId_status_idx" ON "DocumentVersion"("documentId", "status");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_amendsDocumentId_fkey" FOREIGN KEY ("amendsDocumentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_activeVersionId_fkey" FOREIGN KEY ("activeVersionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentPackage" ADD CONSTRAINT "DocumentPackage_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentPackage" ADD CONSTRAINT "DocumentPackage_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentJob" ADD CONSTRAINT "DocumentJob_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentJob" ADD CONSTRAINT "DocumentJob_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve the prior document state for any versions created before this migration.
UPDATE "DocumentVersion" AS version
SET "status" = document."status",
    "processingStartedAt" = CASE
      WHEN document."status" IN ('PROCESSING', 'READY', 'FAILED') THEN version."createdAt"
      ELSE NULL
    END,
    "completedAt" = CASE
      WHEN document."status" IN ('READY', 'FAILED') THEN version."createdAt"
      ELSE NULL
    END
FROM "Document" AS document
WHERE version."documentId" = document."id";

WITH latest_ready_version AS (
  SELECT DISTINCT ON ("documentId") "id", "documentId"
  FROM "DocumentVersion"
  WHERE "status" = 'READY'
  ORDER BY "documentId", "version" DESC
)
UPDATE "Document" AS document
SET "activeVersionId" = latest_ready_version."id"
FROM latest_ready_version
WHERE document."id" = latest_ready_version."documentId"
  AND document."status" = 'READY';
