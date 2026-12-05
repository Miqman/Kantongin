import { z } from 'zod';

export const walletKindSchema = z.enum(['cash', 'bank', 'ewallet']);

export const walletSchema = z.object({
  name: z.string().trim().min(1, 'Nama dompet wajib diisi').max(50, 'Nama dompet maksimal 50 karakter'),
  kind: walletKindSchema.default('cash'),
  initial_balance: z.number().finite('Saldo awal harus berupa angka valid').default(0),
  is_archived: z.boolean().optional().default(false),
});

export const walletUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Nama dompet wajib diisi').max(50, 'Nama dompet maksimal 50 karakter').optional(),
  kind: walletKindSchema.optional(),
  initial_balance: z.number().finite('Saldo awal harus berupa angka valid').optional(),
  is_archived: z.boolean().optional(),
});

export type WalletSchema = typeof walletSchema;
export type WalletUpdateSchema = typeof walletUpdateSchema;
