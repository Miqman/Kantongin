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
import {
  computeInitialNextDate,
  computeNextRecurringDate,
  getDueRecurringRules,
  planRecurringMigration,
} from '../src/lib/recurring.ts';
import {
  checkCategoryBudgetTotalWarning,
  computeCategoryBudgetProgress,
  computeCategorySpendMap,
  evaluateBudgetStatus,
  getTopCategoryBudgets,
} from '../src/lib/budget-helpers.ts';
import {
  computeCycleAnalysis,
  getPaydayCycleByOffset,
} from '../src/lib/analytics.ts';
import { parseVoiceLocally } from '../src/lib/voice-parser.ts';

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

// ── Check 6: Stage 3 Recurring Rules Date Clamping & Catch-Up ───────────────
console.log('[Check 6] Testing Stage 3 recurring date clamping & due-period catch-up...');

// Non-leap year (2026): Jan 31 -> Feb 28 -> Mar 31 -> Apr 30 -> May 31
let d = '2026-01-31';
d = computeNextRecurringDate(d, 31);
assert.strictEqual(d, '2026-02-28');
d = computeNextRecurringDate(d, 31);
assert.strictEqual(d, '2026-03-31');
d = computeNextRecurringDate(d, 31);
assert.strictEqual(d, '2026-04-30');
d = computeNextRecurringDate(d, 31);
assert.strictEqual(d, '2026-05-31');

// Leap year (2028): Jan 31 -> Feb 29 -> Mar 31; Dec 31 -> Jan 31 next year
assert.strictEqual(computeNextRecurringDate('2028-01-31', 31), '2028-02-29');
assert.strictEqual(computeNextRecurringDate('2028-02-29', 31), '2028-03-31');
assert.strictEqual(computeNextRecurringDate('2026-12-31', 31), '2027-01-31');

// Initial next_date relative to local today
assert.strictEqual(computeInitialNextDate(15, '2026-12-05'), '2026-12-15');
assert.strictEqual(computeInitialNextDate(5, '2026-12-05'), '2026-12-05');
assert.strictEqual(computeInitialNextDate(4, '2026-12-05'), '2027-01-04');

// Multi-month missed schedule surfaces 1 period at a time until caught up
const sampleRules = [
  { id: 'r1', wallet_id: 'w1', category_id: 'c1', type: 'expense', amount: 500000, note: 'WiFi', day_of_month: 5, next_date: '2026-10-05', is_active: true },
  { id: 'r2', wallet_id: 'w1', category_id: 'c1', type: 'expense', amount: 100000, note: 'Paused', day_of_month: 1, next_date: '2026-09-01', is_active: false },
];
const due1 = getDueRecurringRules(sampleRules, '2026-12-05');
assert.strictEqual(due1.length, 1);
assert.strictEqual(due1[0].next_date, '2026-10-05');
const nextAfterOct = computeNextRecurringDate(due1[0].next_date, due1[0].day_of_month);
assert.strictEqual(nextAfterOct, '2026-11-05');

// Migration dedup
const recToCreate = planRecurringMigration(
  [
    { id: 'lr1', wallet_id: 'lw1', category_id: 'lc1', type: 'expense', amount: 300000, note: 'Internet', day_of_month: 10, next_date: '2026-12-10', is_active: true },
    { id: 'lr2', wallet_id: 'lw1', category_id: 'lc1', type: 'income', amount: 5000000, note: 'Gaji', day_of_month: 27, next_date: '2026-12-27', is_active: true },
  ],
  [
    { id: 'sr1', wallet_id: 'sw1', category_id: 'sc1', type: 'expense', amount: 300000, note: 'internet ', day_of_month: 10, next_date: '2027-01-10', is_active: true },
  ],
  new Map([['lw1', 'sw1']]),
  new Map([['lc1', 'sc1']]),
  'sw1'
);
assert.strictEqual(recToCreate.length, 1);
assert.strictEqual(recToCreate[0].note, 'Gaji');

console.log('✓ Verified Stage 3 recurring date clamping, catch-up & migration dedup.\n');

// ── Check 7: Stage 4 Category Budgets Thresholds, Top 3 & Total Warning ─────
console.log('[Check 7] Testing Stage 4 category budgets thresholds, top 3 & warning...');

assert.strictEqual(evaluateBudgetStatus(790_000, 1_000_000), 'normal');
assert.strictEqual(evaluateBudgetStatus(800_000, 1_000_000), 'warning');
assert.strictEqual(evaluateBudgetStatus(999_999, 1_000_000), 'warning');
assert.strictEqual(evaluateBudgetStatus(1_000_000, 1_000_000), 'exceeded');
assert.strictEqual(evaluateBudgetStatus(1_250_000, 1_000_000), 'exceeded');

const spendMap = computeCategorySpendMap([
  { type: 'expense', amount: 850_000, category_id: 'c-food' },
  { type: 'expense', amount: 1_200_000, category_id: 'c-shop' },
  { type: 'expense', amount: 100_000, category_id: 'c-trans' },
  { type: 'expense', amount: 400_000, category_id: 'c-fun' },
  { type: 'transfer', amount: 900_000, category_id: null, to_wallet_id: 'w2' },
  { type: 'income', amount: 5_000_000, category_id: 'c-food' },
]);
assert.strictEqual(spendMap['c-food'], 850_000);
assert.strictEqual(spendMap['c-shop'], 1_200_000);

const testBudgets = [
  { id: 'b-global', category_id: null, limit_amount: 2_500_000, period: 'monthly' },
  { id: 'b-food', category_id: 'c-food', limit_amount: 1_000_000, period: 'monthly' },   // 85% warning
  { id: 'b-shop', category_id: 'c-shop', limit_amount: 1_000_000, period: 'monthly' },   // 120% exceeded
  { id: 'b-trans', category_id: 'c-trans', limit_amount: 500_000, period: 'monthly' },   // 20% normal
  { id: 'b-fun', category_id: 'c-fun', limit_amount: 500_000, period: 'monthly' },       // 80% warning
];
const testCats = [
  { id: 'c-food', name: 'Makan', icon: 'restaurant', color: '#ff9800' },
  { id: 'c-shop', name: 'Belanja', icon: 'shopping_cart', color: '#e91e63' },
  { id: 'c-trans', name: 'Transport', icon: 'directions_car', color: '#2196f3' },
  { id: 'c-fun', name: 'Hiburan', icon: 'movie', color: '#9c27b0' },
];

const progress = computeCategoryBudgetProgress(testBudgets, spendMap, testCats);
const top3 = getTopCategoryBudgets(progress, 3);
assert.deepStrictEqual(
  top3.map((p) => p.categoryId),
  ['c-shop', 'c-food', 'c-fun']
);
assert.strictEqual(top3[0].status, 'exceeded');
assert.strictEqual(top3[0].barPercent, 100);
assert.strictEqual(top3[1].status, 'warning');
assert.strictEqual(top3[2].status, 'warning');

const warn = checkCategoryBudgetTotalWarning(testBudgets);
assert.strictEqual(warn.sumCategoryBudgets, 3_000_000);
assert.strictEqual(warn.totalBudget, 2_500_000);
assert.strictEqual(warn.exceedsTotal, true);

console.log('✓ Verified Stage 4 category budgets thresholds, top 3 & total warning.\n');

// ── Check 8: Stage 5 Cycle Analytics (Transfers Excluded & Empty Cycle) ─────
console.log('[Check 8] Testing Stage 5 cycle analytics aggregation & empty cycle handling...');

const c0 = getPaydayCycleByOffset('2026-12-05', 27, 0);
assert.strictEqual(c0.start, '2026-11-27');
assert.strictEqual(c0.end, '2026-12-26');
const c1 = getPaydayCycleByOffset('2026-12-05', 27, 1);
assert.strictEqual(c1.start, '2026-10-27');
assert.strictEqual(c1.end, '2026-11-26');

const analyticsCats = [
  { id: 'c1', name: 'Makan', icon: 'restaurant', color: '#ff9800' },
  { id: 'c2', name: 'Belanja', icon: 'shopping_cart', color: '#e91e63' },
  { id: 'c3', name: 'Gaji', icon: 'payments', color: '#4caf50' },
];
const analyticsTxs = [
  // Current cycle (2026-11-27 .. 2026-12-26)
  { id: 't1', type: 'income', amount: 10_000_000, category_id: 'c3', date: '2026-11-28', note: 'Gaji' },
  { id: 't2', type: 'expense', amount: 600_000, category_id: 'c1', date: '2026-12-01', note: 'Makan A' },
  { id: 't3', type: 'expense', amount: 400_000, category_id: 'c2', date: '2026-12-02', note: 'Belanja B' },
  { id: 't4', type: 'expense', amount: 250_000, category_id: 'c1', date: '2026-12-03', note: 'Makan C' },
  { id: 't5', type: 'expense', amount: 150_000, category_id: 'c2', date: '2026-12-04', note: 'Belanja D' },
  { id: 't6', type: 'expense', amount: 100_000, category_id: 'c1', date: '2026-12-05', note: 'Makan E' },
  { id: 't7', type: 'expense', amount: 50_000, category_id: 'c1', date: '2026-12-05', note: 'Makan F' },
  // Transfer must be excluded
  { id: 't-trf', type: 'transfer', amount: 3_000_000, category_id: null, wallet_id: 'w1', to_wallet_id: 'w2', date: '2026-12-03', note: 'Pindah dana' },
  // Previous cycle (2026-10-27 .. 2026-11-26)
  { id: 't-prev1', type: 'expense', amount: 500_000, category_id: 'c1', date: '2026-11-10', note: 'Makan Lalu' },
];

const res = computeCycleAnalysis(analyticsTxs, analyticsCats, '2026-12-05', 27, 0);
assert.strictEqual(res.isEmpty, false);
assert.strictEqual(res.totals.income, 10_000_000);
assert.strictEqual(res.totals.expense, 1_550_000);
assert.strictEqual(res.totals.net, 8_450_000);
assert.strictEqual(res.trend6Cycles.length, 6);
assert.strictEqual(res.topExpenses.length, 5);
assert.strictEqual(res.topExpenses[0].id, 't2');
assert.strictEqual(res.topExpenses[4].id, 't6'); // t7 (50k) excluded from top 5
const shareSum = res.categoryShares.reduce((s, c) => s + c.sharePercent, 0);
assert.ok(Math.abs(shareSum - 100) < 0.001);

const makanCmp = res.categoryComparisons.find((c) => c.categoryId === 'c1');
assert.strictEqual(makanCmp.previousAmount, 500_000);
assert.strictEqual(makanCmp.currentAmount, 1_000_000);
assert.strictEqual(makanCmp.deltaPercent, 100);

const belanjaCmp = res.categoryComparisons.find((c) => c.categoryId === 'c2');
assert.strictEqual(belanjaCmp.previousAmount, 0);
assert.strictEqual(belanjaCmp.deltaPercent, null); // "Baru"

// Empty cycle check (no NaN)
const emptyRes = computeCycleAnalysis([], analyticsCats, '2026-12-05', 27, 0);
assert.strictEqual(emptyRes.isEmpty, true);
assert.strictEqual(emptyRes.totals.income, 0);
assert.strictEqual(emptyRes.totals.expense, 0);
assert.strictEqual(emptyRes.totals.net, 0);
assert.strictEqual(emptyRes.trend6Cycles.length, 6);
assert.strictEqual(emptyRes.topExpenses.length, 0);

console.log('✓ Verified Stage 5 cycle analytics aggregation & empty cycle handling.\n');

// ── Check 9: Hybrid Local Voice Parser (Non-AI + AI Fallback Triggers) ──────
console.log('[Check 9] Testing local Indonesian voice parser & AI fallback triggers...');

const voiceCats = ['Makan & Minum', 'Transportasi', 'Belanja', 'Tagihan', 'Hiburan', 'Gaji'];

const v1 = parseVoiceLocally('beli kopi 25rb', voiceCats, '2026-12-05');
assert.strictEqual(v1.needsAiFallback, false);
assert.strictEqual(v1.parsed.amount, 25_000);
assert.strictEqual(v1.parsed.transaction_type, 'expense');
assert.strictEqual(v1.parsed.date, '2026-12-05');

const v2 = parseVoiceLocally('gaji bulan ini 5,5 juta', voiceCats, '2026-12-05');
assert.strictEqual(v2.needsAiFallback, false);
assert.strictEqual(v2.parsed.amount, 5_500_000);
assert.strictEqual(v2.parsed.transaction_type, 'income');

const v3 = parseVoiceLocally('bensin 50 ribu kemarin', voiceCats, '2026-12-05');
assert.strictEqual(v3.needsAiFallback, false);
assert.strictEqual(v3.parsed.amount, 50_000);
assert.strictEqual(v3.parsed.date, '2026-12-04');

const v4 = parseVoiceLocally('bayar wifi 350.000 tanggal 3', voiceCats, '2026-12-05');
assert.strictEqual(v4.needsAiFallback, false);
assert.strictEqual(v4.parsed.amount, 350_000);
assert.strictEqual(v4.parsed.date, '2026-12-03');

const v5 = parseVoiceLocally('makan siang seratus lima puluh ribu', voiceCats, '2026-12-05');
assert.strictEqual(v5.needsAiFallback, false);
assert.strictEqual(v5.parsed.amount, 150_000);
assert.strictEqual(
  parseVoiceLocally('belanja dua ratus tujuh puluh lima ribu', voiceCats, '2026-12-05').parsed.amount,
  275_000
);
assert.strictEqual(
  parseVoiceLocally('nabung setengah juta', voiceCats, '2026-12-05').parsed.amount,
  500_000
);

const v6 = parseVoiceLocally('transfer masuk 1 juta 500 ribu', voiceCats, '2026-12-05');
assert.strictEqual(v6.needsAiFallback, false);
assert.strictEqual(v6.parsed.amount, 1_500_000);
assert.strictEqual(v6.parsed.transaction_type, 'income');

const v7 = parseVoiceLocally('terima bonus 500k 2 hari lalu', voiceCats, '2026-12-05');
assert.strictEqual(v7.needsAiFallback, false);
assert.strictEqual(v7.parsed.amount, 500_000);
assert.strictEqual(v7.parsed.transaction_type, 'income');
assert.strictEqual(v7.parsed.date, '2026-12-03');

// Complex / multi-item / missing amount should trigger AI fallback
assert.strictEqual(parseVoiceLocally('kopi 25rb sama roti 15rb', voiceCats, '2026-12-05').needsAiFallback, true);
assert.strictEqual(parseVoiceLocally('beli 2 kopi masing-masing 28 ribu patungan berdua', voiceCats, '2026-12-05').needsAiFallback, true);
assert.strictEqual(parseVoiceLocally('beli kopi di cafe', voiceCats, '2026-12-05').needsAiFallback, true);

console.log('✓ Verified local Indonesian voice parser & AI fallback triggers.\n');
console.log('ALL SELF-CHECKS PASSED SUCCESSFULLY!');
