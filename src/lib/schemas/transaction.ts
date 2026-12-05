import { z } from 'zod';

export const transactionTypeSchema = z.enum(['income', 'expense', 'transfer']);

export const transactionSchema = z
  .object({
    type: transactionTypeSchema.optional(),
    amount: z.number().refine((val) => val !== 0, 'amount tidak boleh 0'),
    category_id: z.string().uuid('category_id harus berupa UUID valid').nullable().optional(),
    wallet_id: z.string().uuid('wallet_id harus berupa UUID valid'),
    to_wallet_id: z.string().uuid('to_wallet_id harus berupa UUID valid').nullable().optional().default(null),
    note: z.string().max(255, 'note maksimal 255 karakter').optional().default(''),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date harus format YYYY-MM-DD'),
    client_id: z.string().uuid('client_id harus berupa UUID valid').optional(),
    created_at: z
      .string()
      .refine((val) => !Number.isNaN(Date.parse(val)), 'created_at harus format ISO datetime valid')
      .optional(),
  })
  .superRefine((data, ctx) => {
    const resolvedType = data.type ?? (data.amount < 0 ? 'income' : 'expense');

    if (resolvedType === 'transfer') {
      if (data.amount <= 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['amount'],
          message: 'Nominal transfer harus lebih dari 0',
        });
      }
      if (!data.to_wallet_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['to_wallet_id'],
          message: 'Dompet tujuan wajib diisi untuk transfer',
        });
      } else if (data.to_wallet_id === data.wallet_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['to_wallet_id'],
          message: 'Dompet tujuan tidak boleh sama dengan dompet asal',
        });
      }
      if (data.category_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['category_id'],
          message: 'Transfer tidak boleh memiliki kategori',
        });
      }
    } else {
      if (!data.category_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['category_id'],
          message: 'Kategori wajib diisi',
        });
      }
      if (data.to_wallet_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['to_wallet_id'],
          message: 'to_wallet_id hanya berlaku untuk transfer',
        });
      }
    }
  });

export const batchBodySchema = z.object({
  transactions: z
    .array(transactionSchema)
    .min(1, 'Minimal 1 transaksi')
    .max(50, 'Maksimal 50 transaksi per request'),
});

export type TransactionSchema = typeof transactionSchema;
export type BatchBodySchema = typeof batchBodySchema;
