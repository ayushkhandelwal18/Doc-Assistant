import { Router } from 'express';
import {
  createEngineer,
  listEvaluationResults,
  listFeedback,
  listUsers,
} from '../controllers/admin.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRoles } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { createEngineerSchema } from '../utils/schemas.js';

const adminRouter = Router();

adminRouter.use(authenticate, requireRoles('ADMIN'));
adminRouter.get('/users', listUsers);
adminRouter.post('/users', validate(createEngineerSchema), createEngineer);
adminRouter.get('/feedback', listFeedback);
adminRouter.get('/evaluations', listEvaluationResults);

export default adminRouter;
