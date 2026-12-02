import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createConversation,
  deleteConversation,
  getConversation,
  getConversationMessages,
  listConversations,
  renameConversation,
  sendMessage,
  streamMessage,
} from '../controllers/chat.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import {
  conversationParamsSchema,
  createConversationSchema,
  renameConversationSchema,
  sendMessageSchema,
} from '../utils/chat-schemas.js';

const chatRouter = Router();
const generationLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: 'Too many chat requests. Please try again later.' });
  },
});

chatRouter.use(authenticate);
chatRouter.get('/conversations', listConversations);
chatRouter.post('/conversations', validate(createConversationSchema), createConversation);
chatRouter.get(
  '/conversations/:conversationId',
  validate(conversationParamsSchema, 'params'),
  getConversation,
);
chatRouter.patch(
  '/conversations/:conversationId',
  validate(conversationParamsSchema, 'params'),
  validate(renameConversationSchema),
  renameConversation,
);
chatRouter.delete(
  '/conversations/:conversationId',
  validate(conversationParamsSchema, 'params'),
  deleteConversation,
);
chatRouter.get(
  '/conversations/:conversationId/messages',
  validate(conversationParamsSchema, 'params'),
  getConversationMessages,
);
chatRouter.post(
  '/conversations/:conversationId/messages',
  generationLimiter,
  validate(conversationParamsSchema, 'params'),
  validate(sendMessageSchema),
  sendMessage,
);
chatRouter.post(
  '/conversations/:conversationId/stream',
  generationLimiter,
  validate(conversationParamsSchema, 'params'),
  validate(sendMessageSchema),
  streamMessage,
);

export default chatRouter;
