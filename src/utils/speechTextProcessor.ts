// Utility untuk pemrosesan akurasi Speech-to-Text, pemformatan teks otomatis,
// penghapusan duplikasi Android Web Speech API, serta perangkum materi belajar.

export type SummaryDensity = 'ringkas' | 'sedang' | 'lengkap';

export interface StudySummaryResult {
  bullets: string[];
  keywords: string[];
  wordCount: number;
  charCount: number;
  sentenceCount: number;
  readingMinutes: number;
}

export interface FormatSegmentOptions {
  autoPunctuate: boolean;
  voiceCommands: boolean;
  lang: string;
}

const INDONESIAN_STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'dalam', 'untuk', 'pada', 'dengan', 'adalah',
  'ini', 'itu', 'juga', 'atau', 'akan', 'sudah', 'telah', 'dapat', 'bisa', 'harus',
  'tidak', 'tak', 'bukan', 'belum', 'sangat', 'lebih', 'paling', 'seperti', 'sebagai',
  'oleh', 'karena', 'sebab', 'namun', 'tetapi', 'tapi', 'sedangkan', 'melainkan',
  'ketika', 'saat', 'jika', 'kalau', 'apabila', 'bahwa', 'agar', 'supaya', 'hingga',
  'sampai', 'tentang', 'mengenai', 'antara', 'terhadap', 'melalui', 'secara', 'bagi',
  'kami', 'kita', 'saya', 'aku', 'anda', 'kamu', 'mereka', 'dia', 'ia', 'beliau',
  'nya', 'pun', 'lah', 'kah', 'ada', 'hanya', 'saja', 'lagi', 'masih', 'semua',
  'setiap', 'beberapa', 'banyak', 'sedikit', 'lain', 'lainnya', 'tersebut', 'yaitu',
  'yakni', 'misalnya', 'contohnya', 'maka', 'jadi', 'lalu', 'kemudian', 'setelah',
  'sebelum', 'selama', 'sementara', 'terus', 'nah', 'oke', 'baik', 'ya', 'iya',
  'gitu', 'begitu', 'gini', 'begini', 'apa', 'siapa', 'mana', 'kapan', 'bagaimana',
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'have',
  'has', 'had', 'not', 'but', 'you', 'your', 'they', 'their', 'will', 'can', 'into',
  'about', 'also', 'than', 'then', 'there', 'here', 'when', 'where', 'what', 'which'
]);

const STUDY_CUE_PATTERNS = [
  /\b(adalah|merupakan|artinya|maksudnya|definisi|pengertian|hakikat)\b/i,
  /\b(tujuan|fungsi|manfaat|hikmah|keutamaan|fadilah|peran)\b/i,
  /\b(syarat|rukun|dalil|hukum|kaidah|prinsip|dasar|landasan|ayat|hadits|hadis)\b/i,
  /\b(kesimpulan|kesimpulannya|intinya|ringkasnya|poin penting|penting|utama)\b/i,
  /\b(pertama|kedua|ketiga|keempat|kelima|selanjutnya|terakhir)\b/i,
  /\b(jenis|macam|kategori|bagian|tahap|langkah|metode|cara|faktor|penyebab|dampak)\b/i,
  /\b(jadi|maka|oleh karena itu|sehingga|dengan demikian|karena itu)\b/i,
  /\b(important|conclusion|summary|definition|means|therefore|because|key point)\b/i
];

const QUESTION_STARTERS = [
  'apakah', 'mengapa', 'kenapa', 'bagaimana', 'kapan', 'kapankah',
  'siapa', 'siapakah', 'di mana', 'dimana', 'ke mana', 'kemana',
  'dari mana', 'berapa', 'berapakah', 'mana', 'manakah',
  'what', 'why', 'how', 'when', 'where', 'who', 'which', 'whose'
];

// Frasa umum bahasa Indonesia yang menggunakan kata "titik" atau "koma" secara literal
const PROTECTED_TITIK_NEXT = /^(didih|leleh|beku|pusat|potong|temu|berat|awal|akhir|balik|fokus|koma|koordinat|api|kritis|jenuh|terang|lemah|tolak|singgung|sentuh|tengah|puncak|terendah|tertinggi|nol|dua)\b/i;

/**
 * Menghapus duplikasi boundary akibat bug Web Speech API (terutama di Chrome Android)
 * tanpa merusak kata ulang alami bahasa Indonesia (mis. "poin poin", "sama sama").
 */
export function deduplicateSpeechSegment(existingText: string, incomingSegment: string): string {
  const existing = existingText.trim();
  const incoming = incomingSegment.trim();

  if (!incoming) return '';
  if (!existing) return incoming;

  const normalizeWord = (w: string) =>
    w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

  const existingWords = existing.split(/\s+/);
  const incomingWords = incoming.split(/\s+/);

  if (existingWords.length === 0 || incomingWords.length === 0) {
    return incoming;
  }

  // 1. Cek apakah seluruh incoming persis mengulang ekor teks yang baru saja masuk
  const incomingNorm = incomingWords.map(normalizeWord).filter(Boolean);
  const tailWindow = existingWords.slice(-Math.max(incomingWords.length + 2, 12));
  const tailNorm = tailWindow.map(normalizeWord).filter(Boolean);

  if (incomingNorm.length >= 2 && tailNorm.length >= incomingNorm.length) {
    const tailEnd = tailNorm.slice(-incomingNorm.length).join(' ');
    if (tailEnd === incomingNorm.join(' ')) {
      return '';
    }
  }

  // 2. Cek overlap multi-kata (minimal 2 kata berurutan) di batas akhir existing & awal incoming
  const maxOverlap = Math.min(12, existingWords.length, incomingWords.length);
  for (let overlap = maxOverlap; overlap >= 2; overlap--) {
    const existingTail = existingWords.slice(-overlap).map(normalizeWord).join(' ');
    const incomingHead = incomingWords.slice(0, overlap).map(normalizeWord).join(' ');

    if (existingTail && existingTail === incomingHead) {
      const remaining = incomingWords.slice(overlap).join(' ').trim();
      return remaining;
    }
  }

  return incoming;
}

/**
 * Mengonversi perintah tanda baca suara opsional menjadi simbol tanda baca.
 */
export function applyVoicePunctuationCommands(text: string): string {
  let result = text;

  result = result.replace(/\bparagraf baru\b/gi, '\n\n');
  result = result.replace(/\bbaris baru\b/gi, '\n');
  result = result.replace(/\btanda tanya\b/gi, '?');
  result = result.replace(/\btanda seru\b/gi, '!');
  result = result.replace(/\btitik koma\b/gi, ';');
  result = result.replace(/\btitik dua\b/gi, ':');

  // Hanya ubah "titik" di akhir frasa atau jika tidak diikuti istilah ilmiah/umum
  result = result.replace(/\btitik\b(?:\s+([a-zA-ZÀ-ÿ]+))?/gi, (match, nextWord?: string) => {
    if (nextWord && PROTECTED_TITIK_NEXT.test(nextWord)) {
      return match;
    }
    return nextWord ? `. ${nextWord}` : '.';
  });

  result = result.replace(/\bkoma\b/gi, ',');

  return result;
}

/**
 * Memformat satu segmen final dari pengenalan suara agar rapi, akurat, dan natural.
 */
export function formatSpokenSegment(
  rawSegment: string,
  previousText: string,
  options: FormatSegmentOptions
): string {
  let segment = rawSegment.replace(/\s+/g, ' ').trim();
  if (!segment) return '';

  const isArabic = options.lang.startsWith('ar');

  if (options.voiceCommands && !isArabic) {
    segment = applyVoicePunctuationCommands(segment);
  }

  // Rapikan spasi sebelum tanda baca
  segment = segment
    .replace(/\s+([.,?!:;])/g, '$1')
    .replace(/([.,?!:;])([^\s\n])/g, '$1 $2')
    .trim();

  if (!segment) return '';

  // Cek apakah segmen perlu diawali huruf kapital
  const prevTrimmed = previousText.trimEnd();
  const shouldCapitalize =
    !isArabic &&
    (!prevTrimmed || /[.?!\n:]$/.test(prevTrimmed));

  if (shouldCapitalize) {
    segment = segment.charAt(0).toUpperCase() + segment.slice(1);
  }

  // Tanda baca otomatis jika segmen final cukup utuh dan belum bertanda baca akhir
  if (options.autoPunctuate && !/[.?!:;,،؟\n]$/.test(segment)) {
    const wordCount = segment.split(/\s+/).filter(Boolean).length;
    if (wordCount >= 3) {
      const lower = segment.toLowerCase();
      const startsWithQuestion = QUESTION_STARTERS.some(
        (q) => lower === q || lower.startsWith(`${q} `)
      );
      if (isArabic) {
        segment = startsWithQuestion ? `${segment}؟` : `${segment}.`;
      } else {
        segment = startsWithQuestion ? `${segment}?` : `${segment}.`;
      }
    }
  }

  return segment;
}

/**
 * Merapikan keseluruhan teks transkrip (spasi, kapitalisasi kalimat, tanda baca).
 */
export function cleanAndFormatFullText(text: string): string {
  if (!text.trim()) return '';

  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const formattedParagraphs = paragraphs.map((paragraph) => {
    const lines = paragraph
      .split('\n')
      .map((line) => {
        let cleaned = line
          .replace(/[ \t]+/g, ' ')
          .replace(/\s+([.,?!:;])/g, '$1')
          .replace(/([.,?!:;])([^\s\d])/g, '$1 $2')
          .replace(/\.{2,}/g, '.')
          .trim();

        if (!cleaned) return '';

        // Kapitalisasi huruf awal baris dan setiap setelah . ? !
        cleaned = cleaned.replace(/(^|[.?!]\s+)([a-zà-ÿ])/g, (_, prefix: string, ch: string) => {
          return `${prefix}${ch.toUpperCase()}`;
        });

        // Tambahkan titik di akhir baris jika belum ada tanda baca akhir dan cukup panjang
        if (!/[.?!:;,،؟]$/.test(cleaned) && cleaned.split(/\s+/).length >= 3) {
          const lower = cleaned.toLowerCase();
          const isQuestion = QUESTION_STARTERS.some((q) => lower.startsWith(`${q} `));
          cleaned += isQuestion ? '?' : '.';
        }

        return cleaned;
      })
      .filter(Boolean);

    return lines.join('\n');
  });

  return formattedParagraphs.join('\n\n');
}

/**
 * Menghitung statistik dasar teks (kata, karakter, kalimat, estimasi waktu baca).
 */
export function getTextStats(text: string): {
  wordCount: number;
  charCount: number;
  sentenceCount: number;
  readingMinutes: number;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { wordCount: 0, charCount: 0, sentenceCount: 0, readingMinutes: 0 };
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  const sentences = splitIntoSentences(trimmed);

  return {
    wordCount: words.length,
    charCount: trimmed.length,
    sentenceCount: sentences.length,
    readingMinutes: Math.max(1, Math.ceil(words.length / 180))
  };
}

/**
 * Memecah teks menjadi kalimat-kalimat utuh.
 */
function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const rawChunks = normalized
    .split(/(?<=[.?!؟])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // Jika teks sangat panjang tanpa tanda baca sama sekali, pecah per ~18 kata agar tetap bisa dirangkum
  const result: string[] = [];
  for (const chunk of rawChunks) {
    const words = chunk.split(/\s+/).filter(Boolean);
    if (words.length > 45 && !/[.?!؟]/.test(chunk)) {
      for (let i = 0; i < words.length; i += 20) {
        const piece = words.slice(i, i + 20).join(' ').trim();
        if (piece) result.push(piece);
      }
    } else {
      result.push(chunk);
    }
  }

  return result;
}

/**
 * Menghasilkan rangkuman poin materi belajar & kata kunci secara otomatis di sisi klien.
 */
export function generateStudySummary(
  text: string,
  density: SummaryDensity = 'sedang'
): StudySummaryResult {
  const stats = getTextStats(text);
  const sentences = splitIntoSentences(text);

  if (sentences.length === 0) {
    return {
      bullets: [],
      keywords: [],
      ...stats
    };
  }

  // Hitung frekuensi kata bermakna
  const freqMap = new Map<string, number>();
  const tokenize = (str: string) =>
    str
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !INDONESIAN_STOPWORDS.has(w) && !/^\d+$/.test(w));

  for (const sentence of sentences) {
    for (const token of tokenize(sentence)) {
      freqMap.set(token, (freqMap.get(token) || 0) + 1);
    }
  }

  // Ekstrak kata kunci teratas
  const keywords = Array.from(freqMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7)
    .map(([word]) => word);

  if (sentences.length <= 2) {
    return {
      bullets: sentences.map((s) => {
        const formatted = s.charAt(0).toUpperCase() + s.slice(1);
        return /[.?!؟]$/.test(formatted) ? formatted : `${formatted}.`;
      }),
      keywords,
      ...stats
    };
  }

  const maxFreq = Math.max(1, ...Array.from(freqMap.values()));

  // Skor setiap kalimat
  const scored = sentences.map((sentence, index) => {
    const tokens = tokenize(sentence);
    const wordLen = sentence.split(/\s+/).filter(Boolean).length;

    let tfScore = 0;
    if (tokens.length > 0) {
      const uniqueTokens = Array.from(new Set(tokens));
      const sumNormFreq = uniqueTokens.reduce(
        (acc, t) => acc + (freqMap.get(t) || 0) / maxFreq,
        0
      );
      tfScore = sumNormFreq / Math.sqrt(tokens.length);
    }

    // Bonus kalimat kunci pembelajaran
    let cueBonus = 1;
    for (const pattern of STUDY_CUE_PATTERNS) {
      if (pattern.test(sentence)) {
        cueBonus += 0.35;
      }
    }

    // Bonus posisi pembuka & penutup
    let positionBonus = 1;
    if (index === 0) positionBonus = 1.25;
    else if (index === sentences.length - 1) positionBonus = 1.15;

    // Penalti kalimat terlalu pendek (<4 kata) atau sangat panjang (>50 kata)
    let lengthFactor = 1;
    if (wordLen < 4) lengthFactor = 0.45;
    else if (wordLen > 50) lengthFactor = 0.8;

    return {
      index,
      sentence,
      score: (tfScore + 0.1) * cueBonus * positionBonus * lengthFactor
    };
  });

  const ratioMap: Record<SummaryDensity, { ratio: number; min: number; max: number }> = {
    ringkas: { ratio: 0.3, min: 2, max: 4 },
    sedang: { ratio: 0.45, min: 3, max: 7 },
    lengkap: { ratio: 0.65, min: 4, max: 12 }
  };

  const cfg = ratioMap[density];
  const targetCount = Math.min(
    sentences.length,
    Math.max(cfg.min, Math.min(cfg.max, Math.ceil(sentences.length * cfg.ratio)))
  );

  // Pilih kalimat skor tertinggi lalu kembalikan ke urutan kronologis asli
  const selected = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, targetCount)
    .sort((a, b) => a.index - b.index)
    .map((item) => {
      const s = item.sentence.trim();
      const capitalized = s.charAt(0).toUpperCase() + s.slice(1);
      return /[.?!؟]$/.test(capitalized) ? capitalized : `${capitalized}.`;
    });

  return {
    bullets: selected,
    keywords,
    ...stats
  };
}

/**
 * Menyalin teks ke clipboard dengan fallback aman untuk semua browser mobile/desktop.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Lanjut ke fallback execCommand
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
