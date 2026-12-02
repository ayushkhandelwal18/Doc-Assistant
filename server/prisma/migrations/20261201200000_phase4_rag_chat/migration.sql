-- Add citation persistence and feedback links without changing existing records.
ALTER TABLE "Message"
ADD COLUMN "clientRequestId" UUID,
ADD COLUMN "inReplyToId" UUID,
ADD COLUMN "citations" JSONB;

ALTER TABLE "DocumentVersion" ADD COLUMN "pageCount" INTEGER;

CREATE UNIQUE INDEX "Message_conversationId_clientRequestId_key"
ON "Message"("conversationId", "clientRequestId");

CREATE UNIQUE INDEX "Message_inReplyToId_key" ON "Message"("inReplyToId");

ALTER TABLE "Message"
ADD CONSTRAINT "Message_inReplyToId_fkey"
FOREIGN KEY ("inReplyToId") REFERENCES "Message"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Feedback"
ADD COLUMN "conversationId" UUID,
ADD COLUMN "messageId" UUID;

CREATE UNIQUE INDEX "Feedback_userId_messageId_key"
ON "Feedback"("userId", "messageId");

CREATE INDEX "Feedback_conversationId_idx"
ON "Feedback"("conversationId");

ALTER TABLE "Feedback"
ADD CONSTRAINT "Feedback_conversationId_fkey"
FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Feedback"
ADD CONSTRAINT "Feedback_messageId_fkey"
FOREIGN KEY ("messageId") REFERENCES "Message"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "DocumentChunk_content_fts_idx"
ON "DocumentChunk" USING GIN (to_tsvector('english', "content"));
