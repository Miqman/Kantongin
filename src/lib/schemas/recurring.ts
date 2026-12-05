import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const recurringRuleSchema = z.object({
  wallet_id: z.string().uuid('wallet_id harus berupa UUID valid'),
  category_id: z.string().uuid('category_id harus berupa UUID valid'),
  type: z.enum(['income', 'expense']),
  amount: z.number().positive('Nominal harus lebih dari 0'),
  note: z.string().max(255, 'Catatan maksimal 255 karakter').optional().default(''),
  day_of_month: z.number().int().min(1, 'Tanggal minimal 1').max(31, 'Tanggal maksimal 31'),
  next_date: z.string().regex(isoDateRegex, 'next_date harus format YYYY-MM-DD'),
  is_active: z.boolean().optional().default(true),
});

export const recurringRuleUpdateSchema = z.object({
  wallet_id: z.string().uuid('wallet_id harus berupa UUID valid').optional(),
  category_id: z.string().uuid('category_id harus berupa UUID valid').optional(),
  type: z.enum(['income', 'expense']).optional(),
  amount: z.number().positive('Nominal harus lebih dari 0').optional(),
  note: z.string().max(255, 'Catatan maksimal 255 karakter').optional(),
  day_of_month: z.number().int().min(1).max(31).optional(),
  next_date: z.string().regex(isoDateRegex, 'next_date harus format YYYY-MM-DD').optional(),
  is_active: z.boolean().optional(),
});

export type RecurringRuleSchema = typeof recurringRuleSchema;
export type RecurringRuleUpdateSchema = typeof recurringRuleUpdateSchema;
