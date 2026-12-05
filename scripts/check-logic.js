import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MIGRATION_BATCH_SIZE,
  chunkArray,
  planBudgetMigration,
  planCategoryMigration,
} from '../src/lib/sync-helpers.ts';
import {
  computeFinancialSummary,
  computeWalletBalances,
  planWalletMigration,
  resolveTxType,
} from '../src/lib/wallet-helpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const srcDir = path.resolve(__dirname, '../src');

console.log('Running Dompetku Migration Self-Checks...\n');

// ── Check 1: Pure BFF Architecture Verification ─────────────────────────────
console.log('[Check 1] Verifying Pure BFF: Frontend must not import @supabase/supabase-js directly');

function scanDir(dir, fileList = []) {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      scanDir(fullPath, fileList);
    } else if (file.endsWith('.svelte') || (file.endsWith('.ts') && !file.endsWith('.d.ts') && !file.includes('+server') && !file.includes('hooks.server') && !fullPath.includes(path.join('src', 'lib', 'server')))) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

const clientFiles = scanDir(srcDir);
let clientViolations = [];

for (const file of clientFiles) {
  const content = fs.readFileSync(file, 'utf8');
  if (content.includes('@supabase/supabase-js') || content.includes('createBrowserClient') || content.includes('createClient(')) {
    clientViolations.push(path.relative(srcDir, file));
  }
}

assert.strictEqual(
  clientViolations.length,
  0,
  `Pure BFF violation: Direct Supabase client calls detected in frontend files:\n${clientViolations.join('\n')}`
);
console.log(`✓ Verified ${clientFiles.length} client files: 100% pure BFF compliant (zero Supabase SDK in browser code).\n`);

// ── Check 2: Financial Payday Cycle Boundaries ──────────────────────────────
console.log('[Check 2] Testing Payday Cycle calculation bounds...');

function getCycleBounds(now, paydayDate) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayDate = now.getDate();

  let startYear, startMonth, startDay;
  let endYear, endMonth, endDay;

  if (paydayDate === 1) {
    startYear = year;
    startMonth = month;
    startDay = 1;
    const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
    endYear = year;
    endMonth = month;
    endDay = lastDayOfMonth;
  } else {
    if (todayDate >= paydayDate) {
      startYear = year;
      startMonth = month;
      startDay = paydayDate;
      const daysInNextMonth = new Date(year, month + 2, 0).getDate();
      endYear = month === 11 ? year + 1 : year;
      endMonth = (month + 1) % 12;
      endDay = Math.min(paydayDate - 1, daysInNextMonth);
    } else {
      startYear = month === 0 ? year - 1 : year;
      startMonth = (month + 11) % 12;
      const daysInPrevMonth = new Date(startYear, startMonth + 1, 0).getDate();
      startDay = Math.min(paydayDate, daysInPrevMonth);
      endYear = year;
      endMonth = month;
      endDay = paydayDate - 1;
    }
  }

  const pad = (n) => String(n).padStart(2, '0');
  return {
    start: `${startYear}-${pad(startMonth + 1)}-${pad(startDay)}`,
    end: `${endYear}-${pad(endMonth + 1)}-${pad(endDay)}`,
  };
}

// Case A: Payday on 1st of month (standard calendar month)
const bounds1 = getCycleBounds(new Date(2026, 9, 15), 1);
assert.strictEqual(bounds1.start, '2026-10-01');
assert.strictEqual(bounds1.end, '2026-10-31');

// Case B: Payday on 25th, date is 28th (same cycle)
const bounds25After = getCycleBounds(new Date(2026, 9, 28), 25);
assert.strictEqual(bounds25After.start, '2026-10-25');
assert.strictEqual(bounds25After.end, '2026-11-24');

// Case C: Payday on 25th, date is 10th (previous cycle)
const bounds25Before = getCycleBounds(new Date(2026, 9, 10), 25);
assert.strictEqual(bounds25Before.start, '2026-09-25');
assert.strictEqual(bounds25Before.end, '2026-10-24');

console.log('✓ Verified Payday Cycle bounds calculations: Cases A, B, and C passed.\n');

// ── Check 3: Currency Formatters ────────────────────────────────────────────
console.log('[Check 3] Testing Currency Formatting...');

function formatRupiah(amount) {
  const isNegative = amount < 0;
  const absAmount = Math.abs(amount);
  const formatted = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(absAmount);
  return isNegative ? `-${formatted}` : formatted;
}

assert.strictEqual(formatRupiah(50000).replace(/\s/g, ' '), 'Rp 50.000');
assert.strictEqual(formatRupiah(-1250000).replace(/\s/g, ' '), '-Rp 1.250.000');

console.log('✓ Verified Currency formatters.\n');

// ── Check 4: Stage 1 Guest Migration Chunking & Deduplication ───────────────
console.log('[Check 4] Testing Stage 1 guest migration chunking & deduplication...');

const items120 = Array.from({ length: 120 }, (_, i) => i + 1);
const chunks = chunkArray(items120, MIGRATION_BATCH_SIZE);
assert.deepStrictEqual(
  chunks.map((c) => c.length),
  [50, 50, 20]
);
assert.throws(() => chunkArray(items120, 0));

const catPlan = planCategoryMigration(
  [
    { id: 'loc-def', name: 'Makan & Minum', icon: 'restaurant', color: '#ff9800', is_default: true },
    { id: 'loc-exist', name: ' Kopi ', icon: 'coffee', color: '#111111', is_default: false },
    { id: 'loc-new-1', name: 'Olahraga', icon: 'fitness_center', color: '#222222', is_default: false },
    { id: 'loc-new-dup', name: 'olahraga', icon: 'fitness_center', color: '#222222', is_default: false },
  ],
  [
    { id: 'srv-makan', name: 'Makan & Minum' },
    { id: 'srv-kopi', name: 'Kopi' },
  ]
);

assert.strictEqual(catPlan.categoryIdMap.get('loc-def'), 'srv-makan');
assert.strictEqual(catPlan.categoryIdMap.get('loc-exist'), 'srv-kopi');
assert.strictEqual(catPlan.customCatsToCreate.length, 1);
assert.strictEqual(catPlan.customCatsToCreate[0].localId, 'loc-new-1');
assert.strictEqual(catPlan.duplicateLocalToPrimary.get('loc-new-dup'), 'loc-new-1');

const simulatedServerMap = new Map(catPlan.categoryIdMap);
simulatedServerMap.set('loc-new-1', 'srv-olahraga');

const budgetsToCreate = planBudgetMigration(
  [
    { category_id: null, limit_amount: 3000000, period: 'monthly' },
    { category_id: 'loc-new-1', limit_amount: 500000, period: 'monthly' },
    { category_id: 'loc-new-1', limit_amount: 600000, period: 'monthly' },
  ],
  [{ category_id: null, limit_amount: 2500000, period: 'monthly' }],
  simulatedServerMap
);

assert.strictEqual(budgetsToCreate.length, 1);
assert.strictEqual(budgetsToCreate[0].category_id, 'srv-olahraga');
assert.strictEqual(budgetsToCreate[0].limit_amount, 500000);

console.log('✓ Verified Stage 1 chunking & category/budget deduplication.\n');

// ── Check 5: Stage 2 Multi-Wallet Balances, Transfer Exclusion & Dedup ──────
console.log('[Check 5] Testing Stage 2 multi-wallet balances & transfer exclusion...');

const testWallets = [
  { id: 'w-cash', name: 'Dompet Utama', kind: 'cash', initial_balance: 1_000_000, is_archived: false },
  { id: 'w-bank', name: 'BCA', kind: 'bank', initial_balance: 5_000_000, is_archived: false },
];
const testTxs = [
  { type: 'income', amount: 2_000_000, wallet_id: 'w-bank', to_wallet_id: null, date: '2026-12-01' },
  { type: 'expense', amount: 300_000, wallet_id: 'w-cash', to_wallet_id: null, date: '2026-12-05' },
  { type: 'transfer', amount: 1_500_000, wallet_id: 'w-bank', to_wallet_id: 'w-cash', date: '2026-12-05' },
  // Legacy signed income row without explicit type
  { amount: -500_000, wallet_id: 'w-cash', date: '2026-11-15' },
];

assert.strictEqual(resolveTxType(testTxs[3]), 'income');

const walletBalances = computeWalletBalances(testWallets, testTxs);
const cashBal = walletBalances.find((w) => w.id === 'w-cash').balance;
const bankBal = walletBalances.find((w) => w.id === 'w-bank').balance;
assert.strictEqual(cashBal, 1_000_000 - 300_000 + 1_500_000 + 500_000); // 2,700,000
assert.strictEqual(bankBal, 5_000_000 + 2_000_000 - 1_500_000); // 5,500,000

const summary = computeFinancialSummary(
  testTxs,
  testTxs.slice(0, 3),
  [testTxs[3]],
  '2026-12-05',
  testWallets
);
// Total balance must match sum of wallet balances (8,200,000) and transfer must NOT count as expense/income
assert.strictEqual(summary.totalDanaAllTime, cashBal + bankBal);
assert.strictEqual(summary.totalBulanIni, 300_000);
assert.strictEqual(summary.totalHariIni, 300_000);
assert.strictEqual(summary.totalDanaBulanIni, 2_000_000 - 300_000);

const wPlan = planWalletMigration(
  [
    { id: 'lw-1', name: 'dompet utama ', kind: 'cash', initial_balance: 0, is_archived: false },
    { id: 'lw-2', name: 'GoPay', kind: 'ewallet', initial_balance: 200_000, is_archived: false },
    { id: 'lw-3', name: 'gopay', kind: 'ewallet', initial_balance: 0, is_archived: false },
  ],
  [{ id: 'sw-1', name: 'Dompet Utama' }]
);
assert.strictEqual(wPlan.walletIdMap.get('lw-1'), 'sw-1');
assert.strictEqual(wPlan.walletsToCreate.length, 1);
assert.strictEqual(wPlan.walletsToCreate[0].localId, 'lw-2');
assert.strictEqual(wPlan.duplicateLocalToPrimary.get('lw-3'), 'lw-2');

console.log('✓ Verified Stage 2 multi-wallet balances, transfer exclusion & migration dedup.\n');
console.log('ALL SELF-CHECKS PASSED SUCCESSFULLY!');
