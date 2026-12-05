// ── Parser Transkrip Suara Lokal (Non-AI, Bahasa Indonesia) ──────────────────
// Dipakai sebagai jalur utama yang instan & gratis (juga bekerja di Mode Tamu / offline).
// Jika kalimat rumit (multi-item, aritmetika/patungan, atau nominal tidak jelas),
// mengembalikan `needsAiFallback: true` agar pemanggil dapat jatuh ke `/api/ai/parse-voice`.

export interface LocalParsedTransaction {
  amount: number | null;
  category_hint: string | null;
  note: string | null;
  date: string | null;
  confidence: 'high' | 'medium' | 'low';
  transaction_type: 'expense' | 'income' | null;
}

export interface LocalVoiceParseResult {
  parsed: LocalParsedTransaction;
  needsAiFallback: boolean;
  reason?: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function formatLocalISO(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDaysISO(baseISO: string, deltaDays: number): string {
  const [y, m1, d] = baseISO.slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m1 - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalISO(dt);
}

const MONTH_MAP: Record<string, number> = {
  januari: 0, jan: 0,
  februari: 1, feb: 1, pebruari: 1,
  maret: 2, mar: 2,
  april: 3, apr: 3,
  mei: 4,
  juni: 5, jun: 5,
  juli: 6, jul: 6,
  agustus: 7, agu: 7, ags: 7,
  september: 8, sep: 8, sept: 8,
  oktober: 9, okt: 9,
  november: 10, nov: 10, nopember: 10,
  desember: 11, des: 11,
};

const SMALL_WORDS: Record<string, number> = {
  nol: 0, satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5,
  enam: 6, tujuh: 7, delapan: 8, sembilan: 9,
  sepuluh: 10, sebelas: 11,
};

const INCOME_KEYWORDS = [
  'gaji', 'gajian', 'bonus', 'thr', 'pemasukan', 'pendapatan',
  'omset', 'omzet', 'dikasih', 'dibayar', 'terima uang', 'dapat uang',
  'uang masuk', 'transfer masuk', 'refund', 'cashback', 'dividen',
  'penjualan', 'honor', 'komisi', 'freelance masuk',
];

const COMPLEX_MATH_PATTERNS = [
  /\b(patungan|dibagi|bagi\s+(?:dua|tiga|empat|\d+)|masing[- ]masing|per\s+orang|ditambah|dikurangi)\b/i,
  /\bdiskon\s+\d+\s*(?:%|persen)\b/i,
];

function extractDatePhrase(
  input: string,
  todayISO: string
): { date: string; cleaned: string } {
  let text = input;
  let date = todayISO;

  // "2 hari lalu" / "3 hari yang lalu" / "dua hari lalu"
  const relDaysMatch = text.match(
    /\b(\d+|satu|dua|tiga|empat|lima|enam|tujuh)\s+hari\s+(?:yang\s+)?lalu\b/i
  );
  if (relDaysMatch) {
    const raw = relDaysMatch[1].toLowerCase();
    const n = SMALL_WORDS[raw] ?? parseInt(raw, 10);
    if (!Number.isNaN(n) && n >= 0 && n <= 365) {
      date = addDaysISO(todayISO, -n);
      text = text.replace(relDaysMatch[0], ' ');
      return { date, cleaned: text };
    }
  }

  // "kemarin dulu" / "kemarin lusa"
  const twoDaysMatch = text.match(/\bkemarin\s+(?:dulu|lusa)\b/i);
  if (twoDaysMatch) {
    date = addDaysISO(todayISO, -2);
    text = text.replace(twoDaysMatch[0], ' ');
    return { date, cleaned: text };
  }

  // "kemarin" / "semalam" / "tadi malam"
  const yesterdayMatch = text.match(/\b(?:kemarin|semalam|tadi\s+malam)\b/i);
  if (yesterdayMatch) {
    date = addDaysISO(todayISO, -1);
    text = text.replace(yesterdayMatch[0], ' ');
    return { date, cleaned: text };
  }

  // "hari ini"
  const todayMatch = text.match(/\bhari\s+ini\b/i);
  if (todayMatch) {
    date = todayISO;
    text = text.replace(todayMatch[0], ' ');
    return { date, cleaned: text };
  }

  // "tanggal 5" / "tanggal 12 desember" / "tgl 3 nov 2026"
  const explicitMatch = text.match(
    /\b(?:tanggal|tgl\.?)\s+(\d{1,2})(?:\s+([a-z]+))?(?:\s+(\d{4}))?\b/i
  );
  if (explicitMatch) {
    const [baseY, baseM1] = todayISO.slice(0, 10).split('-').map(Number);
    const day = parseInt(explicitMatch[1], 10);
    const monthWord = explicitMatch[2]?.toLowerCase();
    const month0 = monthWord && monthWord in MONTH_MAP ? MONTH_MAP[monthWord] : baseM1 - 1;
    const year = explicitMatch[3] ? parseInt(explicitMatch[3], 10) : baseY;

    if (day >= 1 && day <= 31) {
      const maxD = new Date(year, month0 + 1, 0).getDate();
      date = `${year}-${pad2(month0 + 1)}-${pad2(Math.min(day, maxD))}`;
      // Hanya hapus kata bulan jika memang valid nama bulan
      const consumed =
        monthWord && !(monthWord in MONTH_MAP)
          ? explicitMatch[0].replace(new RegExp(`\\s+${explicitMatch[2]}$`, 'i'), '')
          : explicitMatch[0];
      text = text.replace(consumed, ' ');
    }
  }

  return { date, cleaned: text };
}

/**
 * Mengurai frasa angka terbilang bahasa Indonesia (misal "seratus lima puluh ribu",
 * "dua juta setengah", "lima belas ribu", "setengah juta").
 */
function parseTerbilangPhrase(text: string): { amount: number; matched: string } | null {
  const tokens = text.toLowerCase().match(/[a-z]+|\d+/g);
  if (!tokens) return null;

  const isNumWord = (w: string) =>
    w in SMALL_WORDS ||
    w === 'belas' ||
    w === 'puluh' ||
    w === 'ratus' ||
    w === 'seratus' ||
    w === 'seribu' ||
    w === 'ribu' ||
    w === 'rb' ||
    w === 'sejuta' ||
    w === 'juta' ||
    w === 'jt' ||
    w === 'setengah';

  // Cari rangkaian kata angka yang mengandung satuan uang (ribu/juta/seribu/sejuta/ratus)
  const rawMatch = text.match(
    /\b(?:(?:satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|ratus|seratus|seribu|ribu|sejuta|juta|setengah)\s*)+/gi
  );
  if (!rawMatch) return null;

  const candidates: Array<{ amount: number; matched: string }> = [];

  for (const segment of rawMatch) {
    const words = segment.trim().toLowerCase().split(/\s+/).filter(isNumWord);
    if (words.length === 0) continue;

    // Harus memuat indikator besaran uang agar kata seperti "dua" saja ("beli dua kopi") tidak dianggap Rp 2
    const hasMagnitude = words.some((w) =>
      ['ribu', 'seribu', 'juta', 'sejuta', 'ratus', 'seratus'].includes(w)
    );
    if (!hasMagnitude) continue;

    let total = 0;
    let group = 0;
    let pending = 0;

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w === 'sepuluh' || w === 'sebelas') {
        group += pending + SMALL_WORDS[w];
        pending = 0;
      } else if (w in SMALL_WORDS) {
        if (pending > 0) group += pending;
        pending = SMALL_WORDS[w];
      } else if (w === 'belas') {
        group += (pending || 1) + 10;
        pending = 0;
      } else if (w === 'puluh') {
        group += (pending || 1) * 10;
        pending = 0;
      } else if (w === 'seratus') {
        group += pending + 100;
        pending = 0;
      } else if (w === 'ratus') {
        group += (pending || 1) * 100;
        pending = 0;
      } else if (w === 'seribu') {
        total += (group + pending) + 1000;
        group = 0;
        pending = 0;
      } else if (w === 'ribu' || w === 'rb') {
        const val = group + pending;
        total += (val === 0 ? 1 : val) * 1000;
        group = 0;
        pending = 0;
      } else if (w === 'sejuta') {
        total += (group + pending) + 1_000_000;
        group = 0;
        pending = 0;
      } else if (w === 'juta' || w === 'jt') {
        const val = group + pending;
        total += (val === 0 ? 1 : val) * 1_000_000;
        group = 0;
        pending = 0;
      } else if (w === 'setengah') {
        const next = words[i + 1];
        if (next === 'juta' || next === 'jt') {
          total += 500_000;
          i++;
        } else if (next === 'ribu' || next === 'rb') {
          total += 500;
          i++;
        } else if (total >= 1_000_000 && total % 1_000_000 === 0) {
          total += 500_000;
        } else if (total >= 1_000 && total % 1_000 === 0) {
          total += 500;
        }
      }
    }

    total += group + pending;
    if (total >= 100) {
      candidates.push({ amount: Math.round(total), matched: segment.trim() });
    }
  }

  if (candidates.length === 1) return candidates[0];
  return null;
}

interface ExtractedAmount {
  amount: number | null;
  matchedText: string | null;
  multipleFound: boolean;
}

function extractAmount(text: string): ExtractedAmount {
  const matches: Array<{ amount: number; matched: string; start: number; end: number }> = [];

  // Pola gabungan: "1 juta 500 ribu" / "2 juta 250rb" / "1 juta setengah" / "25 ribu 500"
  const compoundPatterns: Array<{ re: RegExp; calc: (m: RegExpExecArray) => number }> = [
    {
      re: /(?:rp\.?\s*)?(\d+)\s*(?:juta|jt)\s+(\d+)\s*(?:ribu|rb|k)\b/gi,
      calc: (m) => parseInt(m[1], 10) * 1_000_000 + parseInt(m[2], 10) * 1_000,
    },
    {
      re: /(?:rp\.?\s*)?(\d+)\s*(?:juta|jt)\s+setengah\b/gi,
      calc: (m) => parseInt(m[1], 10) * 1_000_000 + 500_000,
    },
    {
      re: /(?:rp\.?\s*)?(\d+)\s*(?:ribu|rb)\s+(\d{3})\b/gi,
      calc: (m) => parseInt(m[1], 10) * 1_000 + parseInt(m[2], 10),
    },
  ];

  // Track rentang karakter yang sudah dikonsumsi pola lebih spesifik
  const isOverlapping = (start: number, end: number) =>
    matches.some((x) => !(end <= x.start || start >= x.end));

  for (const { re, calc } of compoundPatterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = m.index + m[0].length;
      if (!isOverlapping(start, end)) {
        const val = calc(m);
        if (val > 0) matches.push({ amount: val, matched: m[0], start, end });
      }
    }
  }

  // Pola dengan pengali juta / ribu / rb / k
  const multiplierRe = /(?:rp\.?\s*)?(\d+(?:[.,]\d{1,2})?)\s*(juta|jt|ribu|rb|k)\b/gi;
  let mm: RegExpExecArray | null;
  while ((mm = multiplierRe.exec(text)) !== null) {
    const start = mm.index;
    const end = mm.index + mm[0].length;
    if (isOverlapping(start, end)) continue;
    const num = parseFloat(mm[1].replace(',', '.'));
    const unit = mm[2].toLowerCase();
    const mult = unit === 'juta' || unit === 'jt' ? 1_000_000 : 1_000;
    const val = Math.round(num * mult);
    if (val > 0) matches.push({ amount: val, matched: mm[0], start, end });
  }

  // Pola format rupiah bertitik/koma ribuan atau angka >= 3 digit (Rp 50.000, 50.000, 25000, 500 perak)
  const plainRe =
    /(?:rp\.?\s*(\d{1,3}(?:[.,]\d{3})+|\d{3,}))|(?:\b(\d{1,3}(?:\.\d{3})+)\b)|(?:\b(\d{3,})\s*(?:rupiah|perak)?\b)/gi;
  let pm: RegExpExecArray | null;
  while ((pm = plainRe.exec(text)) !== null) {
    const start = pm.index;
    const end = pm.index + pm[0].length;
    if (isOverlapping(start, end)) continue;
    const rawNum = (pm[1] || pm[2] || pm[3] || '').replace(/[.,]/g, '');
    const val = parseInt(rawNum, 10);
    if (val >= 100) {
      matches.push({ amount: val, matched: pm[0], start, end });
    }
  }

  if (matches.length > 1) {
    return { amount: null, matchedText: null, multipleFound: true };
  }
  if (matches.length === 1) {
    return { amount: matches[0].amount, matchedText: matches[0].matched, multipleFound: false };
  }

  // Fallback ke angka terbilang bahasa Indonesia ("lima puluh ribu", "setengah juta", dll.)
  const terbilang = parseTerbilangPhrase(text);
  if (terbilang) {
    return { amount: terbilang.amount, matchedText: terbilang.matched, multipleFound: false };
  }

  return { amount: null, matchedText: null, multipleFound: false };
}

function detectCategoryHint(cleanedNote: string, categoryNames: string[]): string | null {
  const lower = cleanedNote.toLowerCase();
  if (!lower) return null;

  // Cek kecocokan langsung terhadap nama kategori milik pengguna (termasuk kategori kustom)
  for (const name of categoryNames) {
    const n = name.trim().toLowerCase();
    if (n && lower.includes(n)) {
      return name;
    }
  }

  return cleanedNote;
}

function cleanNoteText(raw: string): string {
  let note = raw
    .replace(/\b(?:seharga|senilai|sebesar|harga|nominal|rp\.?|rupiah|perak)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-,.:;]+|[-,.:;]+$/g, '')
    .trim();

  if (!note) return '';
  return note.charAt(0).toUpperCase() + note.slice(1);
}

/**
 * Mengurai transkrip suara transaksi bahasa Indonesia secara lokal tanpa memanggil AI.
 */
export function parseVoiceLocally(
  transcript: string,
  categoryNames: string[] = [],
  todayISO: string = formatLocalISO(new Date())
): LocalVoiceParseResult {
  const original = transcript.trim();
  if (!original) {
    return {
      parsed: {
        amount: null,
        category_hint: null,
        note: null,
        date: todayISO,
        confidence: 'low',
        transaction_type: 'expense',
      },
      needsAiFallback: true,
      reason: 'empty',
    };
  }

  // 1. Deteksi kalimat aritmetika/patungan rumit → serahkan ke AI jika tersedia
  if (COMPLEX_MATH_PATTERNS.some((re) => re.test(original))) {
    return {
      parsed: {
        amount: null,
        category_hint: null,
        note: original,
        date: todayISO,
        confidence: 'low',
        transaction_type: 'expense',
      },
      needsAiFallback: true,
      reason: 'complex_math',
    };
  }

  // 2. Ekstrak tanggal lebih dulu agar angka tanggal/tahun tidak salah terbaca sebagai nominal
  const { date, cleaned: afterDate } = extractDatePhrase(original, todayISO);

  // 3. Ekstrak nominal
  const { amount, matchedText, multipleFound } = extractAmount(afterDate);

  if (multipleFound) {
    return {
      parsed: {
        amount: null,
        category_hint: null,
        note: original,
        date,
        confidence: 'low',
        transaction_type: 'expense',
      },
      needsAiFallback: true,
      reason: 'multiple_amounts',
    };
  }

  if (!amount || amount <= 0) {
    return {
      parsed: {
        amount: null,
        category_hint: null,
        note: original,
        date,
        confidence: 'low',
        transaction_type: 'expense',
      },
      needsAiFallback: true,
      reason: 'no_amount',
    };
  }

  // 4. Deteksi tipe pemasukan vs pengeluaran
  const lowerOriginal = original.toLowerCase();
  const isIncome = INCOME_KEYWORDS.some((kw) => lowerOriginal.includes(kw));
  const transactionType: 'income' | 'expense' = isIncome ? 'income' : 'expense';

  // 5. Bentuk catatan bersih & petunjuk kategori
  const withoutAmount = matchedText ? afterDate.replace(matchedText, ' ') : afterDate;
  const note = cleanNoteText(withoutAmount) || (isIncome ? 'Pemasukan' : 'Pengeluaran');
  const categoryHint = detectCategoryHint(note, categoryNames);

  return {
    parsed: {
      amount,
      category_hint: categoryHint,
      note,
      date,
      confidence: 'high',
      transaction_type: transactionType,
    },
    needsAiFallback: false,
  };
}
