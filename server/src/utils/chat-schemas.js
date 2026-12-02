import { z } from 'zod';

const uuid = z.string().uuid();

export const conversationParamsSchema = z.object({
  conversationId: uuid,
}).strict();

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  packageId: uuid.nullable().optional(),
}).strict();

export const renameConversationSchema = z.object({
  title: z.string().trim().min(1).max(120),
}).strict();

export const sendMessageSchema = z.object({
  question: z.string().trim().min(1).max(4000),
  clientRequestId: uuid,
}).strict();

export const feedbackSchema = z.object({
  messageId: uuid,
  rating: z.union([z.literal(-1), z.literal(1)]),
  comment: z.string().trim().max(1000).nullable().optional(),
}).strict();

export const citationParamsSchema = z.object({
  documentId: uuid,
  citationId: uuid,
}).strict();

export const documentPageParamsSchema = z.object({
  documentId: uuid,
  pageNumber: z.coerce.number().int().min(1).max(500),
}).strict();
