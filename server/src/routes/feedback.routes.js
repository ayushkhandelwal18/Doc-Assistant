import { Router } from 'express';
import { submitFeedback } from '../controllers/chat.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { feedbackSchema } from '../utils/chat-schemas.js';

const feedbackRouter = Router();

feedbackRouter.post('/', authenticate, validate(feedbackSchema), submitFeedback);

export default feedbackRouter;
