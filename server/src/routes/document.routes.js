import { Router } from 'express';
import { getDocument, listDocuments } from '../controllers/document.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { uuidParamsSchema } from '../utils/schemas.js';

const documentRouter = Router();

documentRouter.get('/', authenticate, listDocuments);
documentRouter.get('/:documentId', authenticate, validate(uuidParamsSchema, 'params'), getDocument);

export default documentRouter;
