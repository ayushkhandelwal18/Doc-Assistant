import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  deleteDocument,
  downloadDocument,
  getDocument,
  getDocumentCitation,
  getDocumentStatus,
  getDocumentVersions,
  listDocuments,
  processDocument,
  replaceDocument,
  retryDocument,
  updateDocument,
  uploadDocument,
  viewDocumentPage,
} from '../controllers/document.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRoles } from '../middleware/authorize.js';
import { parsePdfUpload, parseUploadMetadata } from '../middleware/document-upload.js';
import { validate } from '../middleware/validate.js';
import { documentUpdateSchema, documentUploadMetadataSchema } from '../utils/document-schemas.js';
import { citationParamsSchema, documentPageParamsSchema } from '../utils/chat-schemas.js';
import { uuidParamsSchema } from '../utils/schemas.js';

const documentRouter = Router();
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: 'Too many document uploads. Please try again later.' });
  },
});

documentRouter.get('/', authenticate, listDocuments);
documentRouter.post(
  '/upload',
  authenticate,
  requireRoles('ADMIN'),
  uploadLimiter,
  parsePdfUpload,
  parseUploadMetadata,
  validate(documentUploadMetadataSchema, 'metadata'),
  uploadDocument,
);
documentRouter.get('/:documentId/status', authenticate, validate(uuidParamsSchema, 'params'), getDocumentStatus);
documentRouter.get('/:documentId/versions', authenticate, validate(uuidParamsSchema, 'params'), getDocumentVersions);
documentRouter.get('/:documentId/download', authenticate, validate(uuidParamsSchema, 'params'), downloadDocument);
documentRouter.get(
  '/:documentId/pages/:pageNumber',
  authenticate,
  validate(documentPageParamsSchema, 'params'),
  viewDocumentPage,
);
documentRouter.get(
  '/:documentId/citations/:citationId',
  authenticate,
  validate(citationParamsSchema, 'params'),
  getDocumentCitation,
);
documentRouter.post(
  '/:documentId/process',
  authenticate,
  requireRoles('ADMIN'),
  validate(uuidParamsSchema, 'params'),
  processDocument,
);
documentRouter.post(
  '/:documentId/retry',
  authenticate,
  requireRoles('ADMIN'),
  validate(uuidParamsSchema, 'params'),
  retryDocument,
);
documentRouter.post(
  '/:documentId/replace',
  authenticate,
  requireRoles('ADMIN'),
  uploadLimiter,
  validate(uuidParamsSchema, 'params'),
  parsePdfUpload,
  replaceDocument,
);
documentRouter.patch(
  '/:documentId',
  authenticate,
  requireRoles('ADMIN'),
  validate(uuidParamsSchema, 'params'),
  validate(documentUpdateSchema),
  updateDocument,
);
documentRouter.delete(
  '/:documentId',
  authenticate,
  requireRoles('ADMIN'),
  validate(uuidParamsSchema, 'params'),
  deleteDocument,
);
documentRouter.get('/:documentId', authenticate, validate(uuidParamsSchema, 'params'), getDocument);

export default documentRouter;
