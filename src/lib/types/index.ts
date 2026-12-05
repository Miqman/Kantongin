// ─────────────────────────────────────────────────────────────────────────────
// Domain types — single source of truth untuk seluruh aplikasi Dompetku SvelteKit
// ─────────────────────────────────────────────────────────────────────────────

export interface ParsedItem {
  name: string;
  amount: number;
  category_hint: string | null;
}

export interface ParsedTransaction {
  amount: number | null;
  category_hint: string | null;
  note: string | null;
  date: string | null;
  confidence: 'high' | 'medium' | 'low';
  transaction_type: 'expense' | 'income' | null;
  items?: ParsedItem[];
}

export interface HealthCheckResult {
  online: boolean;
  latencyMs?: number;
  provider: string;
  error?: string;
}

export type BudgetPeriod = 'monthly' | 'weekly';
export type WalletKind = 'cash' | 'bank' | 'ewallet';
export type TransactionType = 'income' | 'expense' | 'transfer';

export interface Wallet {
  id: string;
  user_id: string | null;
  name: string;
  kind: WalletKind;
  initial_balance: number;
  is_archived: boolean;
  created_at?: string;
  balance?: number;
}

export interface Category {
  id: string;
  user_id: string | null;
  name: string;
  icon: string;
  color: string;
  is_default: boolean;
}

export interface Transaction {
  id: string;
  user_id: string | null;
  client_id?: string;
  type: TransactionType;
  amount: number;
  category_id: string | null;
  category: Category | null;
  wallet_id: string;
  to_wallet_id?: string | null;
  wallet?: Wallet | null;
  to_wallet?: Wallet | null;
  recurring_id?: string | null;
  recurring_date?: string | null;
  note: string;
  date: string;           // ISO date string: "YYYY-MM-DD"
  created_at: string;     // ISO datetime string
}

export interface Budget {
  id: string;
  user_id: string | null;
  category_id: string | null;
  category: Category | null;
  limit_amount: number;
  period: BudgetPeriod;
}

export interface RecurringRule {
  id: string;
  user_id: string | null;
  wallet_id: string;
  category_id: string;
  category?: Category | null;
  type: 'income' | 'expense';
  amount: number;
  note: string;
  day_of_month: number;
  next_date: string; // YYYY-MM-DD
  is_active: boolean;
  created_at?: string;
}

export interface RecurringRuleInput {
  wallet_id: string;
  category_id: string;
  type: 'income' | 'expense';
  amount: number;
  note?: string;
  day_of_month: number;
  next_date: string;
  is_active?: boolean;
}

export interface AppUser {
  id: string;
  email: string | undefined;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Input types — untuk form / API payload (tanpa id / timestamps)
// ─────────────────────────────────────────────────────────────────────────────

export interface TransactionInput {
  type: TransactionType;
  amount: number;
  category_id: string | null;
  wallet_id: string;
  to_wallet_id?: string | null;
  note?: string;
  date: string;
  client_id?: string;
}

export interface WalletInput {
  name: string;
  kind: WalletKind;
  initial_balance?: number;
  is_archived?: boolean;
}

export interface CategoryInput {
  name: string;
  icon: string;
  color: string;
  is_default?: boolean;
}

export interface BudgetInput {
  limit_amount: number;
  period?: BudgetPeriod;
  category_id?: string | null;
}

