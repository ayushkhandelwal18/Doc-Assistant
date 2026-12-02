import { Router } from 'express';
import {
  createPackage,
  getPackage,
  listPackages,
  updatePackage,
} from '../controllers/package.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRoles } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import {
  createPackageSchema,
  updatePackageSchema,
  uuidParamsSchema,
} from '../utils/schemas.js';

const packageRouter = Router();

packageRouter.get('/', authenticate, listPackages);
packageRouter.post('/', authenticate, requireRoles('ADMIN'), validate(createPackageSchema), createPackage);
packageRouter.get('/:packageId', authenticate, validate(uuidParamsSchema, 'params'), getPackage);
packageRouter.patch(
  '/:packageId',
  authenticate,
  requireRoles('ADMIN'),
  validate(uuidParamsSchema, 'params'),
  validate(updatePackageSchema),
  updatePackage,
);

export default packageRouter;
