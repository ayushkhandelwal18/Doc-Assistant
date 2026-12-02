-- AlterTable
ALTER TABLE "Document" ADD COLUMN "isEvaluationFixture" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Document_isEvaluationFixture_status_idx" ON "Document"("isEvaluationFixture", "status");
