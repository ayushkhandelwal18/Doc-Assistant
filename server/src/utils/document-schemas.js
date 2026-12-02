import { z } from 'zod';

const documentType = z.enum([
  'CONTRACT',
  'TECHNICAL_SPECIFICATION',
  'QUALITY_MANUAL',
  'CIRCULAR',
  'MOM',
  'OTHER',
]);

const dateOnlyString = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  });

const dateOnly = z.union([
  dateOnlyString,
  z.literal(''),
  z.null(),
]).optional().transform((value) => (
  typeof value === 'string' && value
    ? new Date(`${value}T00:00:00.000Z`)
    : value === undefined
      ? undefined
      : null
));

const packageCodes = z.array(
  z.string().trim().toUpperCase().regex(/^PKG-[A-Z0-9-]+$/),
).max(100).refine(
  (values) => new Set(values).size === values.length,
  'Package codes must be unique.',
);

const metadataFields = {
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  documentNumber: z.string().trim().max(128).nullable().optional(),
  type: documentType,
  packageCodes,
  allPackages: z.boolean(),
  isEvaluationFixture: z.boolean().optional(),
  issueDate: dateOnly,
  effectiveDate: dateOnly,
  amendsDocumentId: z.string().uuid().nullable().optional(),
  targetClauseNumber: z.string().trim().max(100).nullable().optional(),
  amendmentDescription: z.string().trim().max(5000).nullable().optional(),
};

function addScopeIssues(value, context) {
  if (value.allPackages && value.packageCodes.length > 0) {
    context.addIssue({
      code: 'custom',
      path: ['packageCodes'],
      message: 'Select specific packages or All Packages, not both.',
    });
  }

  if (!value.allPackages && value.packageCodes.length === 0) {
    context.addIssue({
      code: 'custom',
      path: ['packageCodes'],
      message: 'Select at least one package or choose All Packages.',
    });
  }
}

export const documentUploadMetadataSchema = z.object(metadataFields)
  .strict()
  .superRefine((value, context) => {
    addScopeIssues(value, context);

    if (value.type === 'CIRCULAR') {
      for (const field of ['amendsDocumentId', 'targetClauseNumber', 'amendmentDescription']) {
        if (!value[field]) {
          context.addIssue({
            code: 'custom',
            path: [field],
            message: 'This field is required for circular documents.',
          });
        }
      }
    }

    if (value.issueDate && value.effectiveDate && value.effectiveDate < value.issueDate) {
      context.addIssue({
        code: 'custom',
        path: ['effectiveDate'],
        message: 'Effective date cannot be earlier than issue date.',
      });
    }
  });

export const documentUpdateSchema = z.object({
  ...Object.fromEntries(
    Object.entries(metadataFields).map(([field, schema]) => [field, schema.optional()]),
  ),
}).strict()
  .refine((value) => Object.keys(value).length > 0)
  .superRefine((value, context) => {
    if ((value.packageCodes === undefined) !== (value.allPackages === undefined)) {
      context.addIssue({
        code: 'custom',
        path: ['packageCodes'],
        message: 'Send packageCodes and allPackages together when changing document access.',
      });
    }

    if (value.packageCodes !== undefined || value.allPackages !== undefined) {
      const allPackages = value.allPackages ?? false;
      const selectedPackages = value.packageCodes ?? [];

      if ((!allPackages && selectedPackages.length === 0)
        || (allPackages && selectedPackages.length > 0)) {
        context.addIssue({
          code: 'custom',
          path: ['packageCodes'],
          message: 'Choose one or more packages or select All Packages.',
        });
      }
    }

    if (value.type === 'CIRCULAR') {
      for (const field of ['amendsDocumentId', 'targetClauseNumber', 'amendmentDescription']) {
        if (!(value[field] ?? null)) {
          context.addIssue({
            code: 'custom',
            path: [field],
            message: 'This field is required for circular documents.',
          });
        }
      }
    }
  });
