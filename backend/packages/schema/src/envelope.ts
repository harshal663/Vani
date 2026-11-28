import { z } from 'zod';
import { ErrorCodeEnum } from './enums.js';

export const ApiErrorDetailSchema = z.object({
  field: z.string().optional(),
  code: z.string().optional(),
  message: z.string(),
});
export type ApiErrorDetail = z.infer<typeof ApiErrorDetailSchema>;

export const ApiMetaSchema = z.object({
  requestId: z.string(),
  schemaVersion: z.literal('1.0').optional(),
});
export type ApiMeta = z.infer<typeof ApiMetaSchema>;

export const ApiErrorBodySchema = z.object({
  code: ErrorCodeEnum.or(z.string()),
  message: z.string(),
  retryable: z.boolean(),
  details: z.array(ApiErrorDetailSchema).default([]),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export const ApiErrorResponseSchema = z.object({
  success: z.literal(false),
  error: ApiErrorBodySchema,
  meta: z.object({
    requestId: z.string(),
  }),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export function createApiSuccessSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    success: z.literal(true),
    data: dataSchema,
    meta: z.object({
      requestId: z.string(),
      schemaVersion: z.literal('1.0'),
    }),
  });
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta: {
    requestId: string;
    schemaVersion: '1.0';
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;
