import { z } from 'zod';

const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string()
    .min(1)
    .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, 'Password is too long.'),
}).strict();

export const createEngineerSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(120),
  password: z.string()
    .min(8)
    .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, 'Password is too long.'),
  packageCodes: z.array(z.string().trim().toUpperCase().regex(/^PKG-[A-Z0-9-]+$/)).max(50).default([]),
}).strict();

export const createPackageSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^PKG-[A-Z0-9-]+$/),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
}).strict();

export const updatePackageSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
}).strict().refine((values) => Object.keys(values).length > 0);

export const uuidParamsSchema = z.object({
  packageId: z.string().uuid().optional(),
  documentId: z.string().uuid().optional(),
});
