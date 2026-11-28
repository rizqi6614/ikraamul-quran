import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Mic,
  Square,
  Copy,
  Check,
  Sparkles,
  Trash2,
  Save,
  Download,
  FileText,
  ListChecks,
  Languages,
  Wand2,
  Clock,
  AlertCircle,
  BookOpen,
  RotateCcw,
  CornerDownLeft,
  Info,
  ChevronDown,
  ChevronUp,
  AudioLines
} from 'lucide-react';
import {
  deduplicateSpeechSegment,
  formatSpokenSegment,
  cleanAndFormatFullText,
  generateStudySummary,
  getTextStats,
  copyTextToClipboard,
  SummaryDensity
} from '@/utils/speechTextProcessor';
import { formatDateTime, formatSecondsToTime } from '@/utils/formatters';

// TypeScript definitions for Web Speech API (Chrome, Edge, Safari, Android WebView)
interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onend: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onsoundstart: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onsoundend: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onspeechstart: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onspeechend: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onresult: ((this: SpeechRecognitionInstance, ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((this: SpeechRecognitionInstance, ev: SpeechRecognitionErrorEventLike) => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

interface SavedVoiceNote {
  id: string;
  title: string;
  lang: string;
  transcript: string;
  createdAt: string;
  wordCount: number;
}

const LANGUAGE_OPTIONS = [
  { code: 'id-ID', label: 'Bahasa Indonesia', short: 'ID', dir: 'ltr' as const },
  { code: 'en-US', label: 'English (US)', short: 'EN', dir: 'ltr' as const },
  { code: 'ar-SA', label: 'Bahasa Arab (العربية)', short: 'AR', dir: 'rtl' as const },
  { code: 'su-ID', label: 'Bahasa Sunda', short: 'SU', dir: 'ltr' as const }
];

const STORAGE_KEY = 'iq_voice_notes_v1';

export const SuaraKeTeksPage: React.FC = () => {
  // Check browser SpeechRecognition support once
  const SpeechRecognitionAPI = useMemo<SpeechRecognitionConstructor | null>(() => {
    if (typeof window === 'undefined') return null;
    const w = window as WindowWithSpeech;
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }, []);

  const isSupported = Boolean(SpeechRecognitionAPI);

  // Core transcript & editor state
  const [noteTitle, setNoteTitle] = useState<string>('');
  const [transcript, setTranscript] = useState<string>('');
  const [interimText, setInterimText] = useState<string>('');
  const [selectedLang, setSelectedLang] = useState<string>('id-ID');

  // Accuracy & formatting options
  const [autoPunctuate, setAutoPunctuate] = useState<boolean>(true);
  const [autoParagraphPause, setAutoParagraphPause] = useState<boolean>(true);
  const [voiceCommands, setVoiceCommands] = useState<boolean>(false);

  // Recording & status state
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isSpeechDetected, setIsSpeechDetected] = useState<boolean>(false);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [avgConfidence, setAvgConfidence] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  // Summary & UI state
  const [summaryDensity, setSummaryDensity] = useState<SummaryDensity>('sedang');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showTips, setShowTips] = useState<boolean>(false);

  // Saved notes history
  const [savedNotes, setSavedNotes] = useState<SavedVoiceNote[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  // Mutable refs for zero-lag, zero-duplication continuous recognition
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const shouldKeepListeningRef = useRef<boolean>(false);
  const restartTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const transcriptRef = useRef<string>('');
  const lastFinalTimestampRef = useRef<number>(0);
  const processedSessionIndexesRef = useRef<Set<number>>(new Set());
  const confidenceSamplesRef = useRef<number[]>([]);
  const optionsRef = useRef({
    lang: selectedLang,
    autoPunctuate,
    autoParagraphPause,
    voiceCommands
  });

  // Keep refs synchronized with latest state
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    optionsRef.current = {
      lang: selectedLang,
      autoPunctuate,
      autoParagraphPause,
      voiceCommands
    };
  }, [selectedLang, autoPunctuate, autoParagraphPause, voiceCommands]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(savedNotes));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedNotes]);

  const showToast = useCallback((msg: string) => {
    setStatusToast(msg);
    setTimeout(() => {
      setStatusToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    shouldKeepListeningRef.current = false;
    if (restartTimeoutRef.current) {
      clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }
    stopTimer();

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onstart = null;
      rec.onspeechstart = null;
      rec.onspeechend = null;
      try {
        rec.stop();
      } catch {
        // Ignore if already stopped
      }
    }

    setIsListening(false);
    setIsSpeechDetected(false);
    setIsReconnecting(false);
    setInterimText('');
  }, [stopTimer]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      if (restartTimeoutRef.current) clearTimeout(restartTimeoutRef.current);
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const launchRecognitionSession = useCallback(function startSession() {
    if (!SpeechRecognitionAPI || !shouldKeepListeningRef.current) return;

    try {
      const recognition = new SpeechRecognitionAPI();
      recognitionRef.current = recognition;
      processedSessionIndexesRef.current = new Set();

      recognition.lang = optionsRef.current.lang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 3;

      recognition.onstart = () => {
        setIsListening(true);
        setIsReconnecting(false);
        setErrorMsg(null);
      };

      recognition.onspeechstart = () => {
        setIsSpeechDetected(true);
      };

      recognition.onspeechend = () => {
        setIsSpeechDetected(false);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        setIsSpeechDetected(true);

        let liveInterim = '';
        let newlyFinalized = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (!result || result.length === 0) continue;

          if (result.isFinal) {
            // Cegah index yang sama diproses dua kali dalam satu sesi
            if (processedSessionIndexesRef.current.has(i)) continue;
            processedSessionIndexesRef.current.add(i);

            // Pilih alternatif dengan tingkat kepercayaan (confidence) tertinggi
            let bestAlt = result[0];
            for (let a = 1; a < result.length; a++) {
              const candidate = result[a];
              if (candidate && candidate.confidence > bestAlt.confidence) {
                bestAlt = candidate;
              }
            }

            if (bestAlt.confidence > 0) {
              confidenceSamplesRef.current.push(bestAlt.confidence);
              const recent = confidenceSamplesRef.current.slice(-20);
              const mean = recent.reduce((acc, v) => acc + v, 0) / recent.length;
              setAvgConfidence(Math.round(mean * 100));
            }

            const rawPiece = bestAlt.transcript.trim();
            if (rawPiece) {
              newlyFinalized = newlyFinalized ? `${newlyFinalized} ${rawPiece}` : rawPiece;
            }
          } else {
            const interimPiece = result[0]?.transcript || '';
            liveInterim += interimPiece;
          }
        }

        setInterimText(liveInterim.trim());

        if (newlyFinalized) {
          const current = transcriptRef.current;
          const deduped = deduplicateSpeechSegment(current, newlyFinalized);

          if (deduped) {
            const now = Date.now();
            const silenceGapMs =
              lastFinalTimestampRef.current > 0 ? now - lastFinalTimestampRef.current : 0;
            lastFinalTimestampRef.current = now;

            const shouldInsertParagraph =
              optionsRef.current.autoParagraphPause &&
              current.trim().length > 0 &&
              silenceGapMs >= 5500;

            const prefixContext = shouldInsertParagraph ? `${current.trimEnd()}\n\n` : current;

            const formatted = formatSpokenSegment(deduped, prefixContext, {
              autoPunctuate: optionsRef.current.autoPunctuate,
              voiceCommands: optionsRef.current.voiceCommands,
              lang: optionsRef.current.lang
            });

            if (formatted) {
              let updated = '';
              if (!current.trim()) {
                updated = formatted;
              } else if (shouldInsertParagraph) {
                updated = `${current.trimEnd()}\n\n${formatted}`;
              } else if (current.endsWith('\n') || formatted.startsWith('\n')) {
                updated = `${current}${formatted}`;
              } else if (/^[.,?!:;]/.test(formatted)) {
                updated = `${current.trimEnd()}${formatted}`;
              } else {
                updated = `${current.trimEnd()} ${formatted}`;
              }

              transcriptRef.current = updated;
              setTranscript(updated);
            }
          }
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const err = event.error;
        if (err === 'no-speech') {
          // Normal saat pembicara sedang jeda — biarkan onend me-restart otomatis
          setIsSpeechDetected(false);
          return;
        }
        if (err === 'aborted') {
          return;
        }
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          setErrorMsg(
            'Izin mikrofon ditolak. Mohon izinkan akses mikrofon di pengaturan browser Anda lalu coba lagi.'
          );
          stopRecognition();
          return;
        }
        if (err === 'audio-capture') {
          setErrorMsg(
            'Mikrofon tidak terdeteksi atau sedang dipakai aplikasi lain. Pastikan mikrofon aktif lalu coba lagi.'
          );
          stopRecognition();
          return;
        }
        if (err === 'network') {
          setErrorMsg(
            'Koneksi internet terputus. Pengenalan suara berakurasi tinggi membutuhkan koneksi internet yang stabil.'
          );
          stopRecognition();
          return;
        }
        setErrorMsg(`Terjadi kendala pengenalan suara (${err}). Silakan tekan mulai kembali.`);
      };

      recognition.onend = () => {
        setIsSpeechDetected(false);
        setInterimText('');

        // Jika pengguna belum menekan tombol Stop, sambung ulang otomatis agar rekaman kuliah/materi tidak terputus
        if (shouldKeepListeningRef.current) {
          setIsReconnecting(true);
          restartTimeoutRef.current = setTimeout(() => {
            if (shouldKeepListeningRef.current) {
              startSession();
            }
          }, 180);
        } else {
          setIsListening(false);
          setIsReconnecting(false);
        }
      };

      recognition.start();
    } catch {
      setErrorMsg('Gagal memulai mikrofon. Silakan coba tekan tombol rekam kembali.');
      stopRecognition();
    }
  }, [SpeechRecognitionAPI, stopRecognition]);

  const startRecognition = useCallback(() => {
    if (!isSupported) {
      setErrorMsg(
        'Browser ini belum mendukung pengenalan suara otomatis. Gunakan Google Chrome, Microsoft Edge, atau Chrome di Android untuk akurasi terbaik.'
      );
      return;
    }

    setErrorMsg(null);
    shouldKeepListeningRef.current = true;
    lastFinalTimestampRef.current = Date.now();
    confidenceSamplesRef.current = [];
    setRecordingSeconds(0);

    stopTimer();
    timerIntervalRef.current = setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);

    launchRecognitionSession();
  }, [isSupported, launchRecognitionSession, stopTimer]);

  const handleToggleListening = () => {
    if (isListening || shouldKeepListeningRef.current) {
      stopRecognition();
    } else {
      startRecognition();
    }
  };

  const handleLanguageChange = (newLang: string) => {
    setSelectedLang(newLang);
    optionsRef.current.lang = newLang;

    if (isListening || shouldKeepListeningRef.current) {
      // Restart sesi pengenalan dengan bahasa baru secara mulus
      const currentRec = recognitionRef.current;
      if (currentRec) {
        try {
          currentRec.stop();
        } catch {
          // Ignore
        }
      }
      showToast(`Bahasa pengenalan diubah ke ${LANGUAGE_OPTIONS.find((l) => l.code === newLang)?.label}`);
    }
  };

  const handleInsertParagraphBreak = () => {
    const trimmed = transcriptRef.current.trimEnd();
    if (!trimmed) return;
    const updated = `${trimmed}\n\n`;
    transcriptRef.current = updated;
    setTranscript(updated);
    showToast('Paragraf baru ditambahkan');
  };

  const handleCleanText = () => {
    if (!transcript.trim()) return;
    const cleaned = cleanAndFormatFullText(transcript);
    transcriptRef.current = cleaned;
    setTranscript(cleaned);
    showToast('Teks berhasil dirapikan!');
  };

  const handleClearTranscript = () => {
    if (!transcript.trim() && !interimText.trim()) return;
    if (confirm('Hapus seluruh teks transkrip yang sedang dibuka?')) {
      transcriptRef.current = '';
      setTranscript('');
      setInterimText('');
      setAvgConfidence(null);
      setRecordingSeconds(0);
    }
  };

  // Computed stats & live study summary
  const combinedDisplayText = useMemo(() => {
    const base = transcript.trim();
    const live = interimText.trim();
    if (base && live) return `${base} ${live}`;
    return base || live;
  }, [transcript, interimText]);

  const textStats = useMemo(() => getTextStats(combinedDisplayText), [combinedDisplayText]);

  const studySummary = useMemo(
    () => generateStudySummary(transcript, summaryDensity),
    [transcript, summaryDensity]
  );

  const selectedLangObj = useMemo(
    () => LANGUAGE_OPTIONS.find((l) => l.code === selectedLang) || LANGUAGE_OPTIONS[0],
    [selectedLang]
  );

  // Copy helpers
  const triggerCopy = async (key: string, content: string, toastMessage: string) => {
    if (!content.trim()) return;
    const ok = await copyTextToClipboard(content);
    if (ok) {
      setCopiedKey(key);
      showToast(toastMessage);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } else {
      alert('Gagal menyalin otomatis. Silakan blok teks dan salin secara manual.');
    }
  };

  const handleCopyTranscript = () => {
    triggerCopy('transcript', combinedDisplayText, 'Teks transkrip berhasil disalin!');
  };

  const handleCopySummary = () => {
    if (studySummary.bullets.length === 0) return;
    const titleHeader = noteTitle.trim() ? `Rangkuman: ${noteTitle.trim()}\n\n` : 'Rangkuman Materi Belajar:\n\n';
    const bulletsText = studySummary.bullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n');
    const keywordsLine =
      studySummary.keywords.length > 0
        ? `\n\nKata Kunci: ${studySummary.keywords.join(', ')}`
        : '';
    triggerCopy('summary', `${titleHeader}${bulletsText}${keywordsLine}`, 'Ringkasan materi berhasil disalin!');
  };

  const handleCopyAllFormatted = () => {
    if (!combinedDisplayText.trim()) return;
    const title = noteTitle.trim() || 'Catatan Materi Belajar';
    const bulletsText =
      studySummary.bullets.length > 0
        ? `POIN RINGKASAN:\n${studySummary.bullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n')}\n\n`
        : '';
    const fullDoc = `${title.toUpperCase()}\n${'='.repeat(Math.min(40, title.length))}\n\n${bulletsText}TRANSKRIP LENGKAP:\n${combinedDisplayText}`;
    triggerCopy('full', fullDoc, 'Ringkasan & transkrip lengkap berhasil disalin!');
  };

  const handleDownloadTxt = () => {
    if (!combinedDisplayText.trim()) return;
    const safeTitle = (noteTitle.trim() || 'catatan-belajar-iq-uninus')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const title = noteTitle.trim() || 'Catatan Materi Belajar — IQ UNINUS';
    const bulletsText =
      studySummary.bullets.length > 0
        ? `POIN RINGKASAN:\n${studySummary.bullets.map((b, idx) => `${idx + 1}. ${b}`).join('\n')}\n\n`
        : '';
    const content = `${title}\nTanggal: ${formatDateTime(new Date().toISOString())}\n\n${bulletsText}TRANSKRIP LENGKAP:\n${combinedDisplayText}\n`;

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeTitle || 'catatan-suara'}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('File catatan (.txt) berhasil diunduh!');
  };

  const handleSaveNote = () => {
    const textToSave = cleanAndFormatFullText(combinedDisplayText);
    if (!textToSave) {
      alert('Belum ada teks untuk disimpan. Silakan rekam suara terlebih dahulu.');
      return;
    }

    const newNote: SavedVoiceNote = {
      id: `vnote-${Date.now()}`,
      title: noteTitle.trim() || `Catatan Belajar (${new Date().toLocaleDateString('id-ID')})`,
      lang: selectedLang,
      transcript: textToSave,
      createdAt: new Date().toISOString(),
      wordCount: getTextStats(textToSave).wordCount
    };

    setSavedNotes((prev) => [newNote, ...prev]);
    showToast('Catatan materi berhasil disimpan!');
  };

  const handleLoadNote = (note: SavedVoiceNote) => {
    if (isListening) stopRecognition();
    setNoteTitle(note.title);
    setSelectedLang(note.lang);
    transcriptRef.current = note.transcript;
    setTranscript(note.transcript);
    setInterimText('');
    showToast(`Catatan "${note.title}" dimuat ke editor`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteNote = (id: string) => {
    if (confirm('Hapus catatan belajar tersimpan ini?')) {
      setSavedNotes((prev) => prev.filter((n) => n.id !== id));
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Floating Toast Feedback */}
      {statusToast && (
        <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 bg-emerald-900 text-white text-xs font-bold px-4 py-2.5 rounded-2xl shadow-xl border border-emerald-700 flex items-center gap-2 animate-in fade-in slide-in-from-bottom-3">
          <Check className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{statusToast}</span>
        </div>
      )}

      {/* Header Section */}
      <div className="bg-gradient-to-r from-emerald-800 via-emerald-700 to-teal-800 rounded-3xl p-5 sm:p-6 text-white shadow-lg relative overflow-hidden">
        <div className="absolute -right-8 -bottom-8 w-44 h-44 bg-white/10 rounded-full blur-2xl pointer-events-none" />
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/50 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold">
              <AudioLines className="w-3.5 h-3.5 text-amber-300" />
              <span>Transkrip Suara Real-Time &amp; Rangkuman Belajar</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Suara ke Teks (Catat Materi)
            </h1>
            <p className="text-xs text-emerald-100/90 max-w-xl leading-relaxed">
              Ubah penjelasan dosen, kajian, atau ucapan materi belajar menjadi teks akurat secara langsung. Dilengkapi perapihan tanda baca, rangkuman poin otomatis, dan tombol salin sekali klik.
            </p>
          </div>

          {/* Language Selector */}
          <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-3 sm:min-w-52 shrink-0">
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-100 mb-1.5">
              <Languages className="w-3.5 h-3.5 text-amber-300" />
              <span>Bahasa Pengenalan Suara</span>
            </label>
            <select
              value={selectedLang}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white text-slate-900 text-xs font-bold outline-none focus:ring-2 focus:ring-amber-300 cursor-pointer"
            >
              {LANGUAGE_OPTIONS.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Browser Compatibility Warning if Unsupported */}
      {!isSupported && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-amber-950">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold">Browser Anda belum mendukung fitur rekam Suara ke Teks langsung.</p>
            <p className="text-amber-800 leading-relaxed">
              Untuk akurasi pengenalan suara terbaik, silakan buka aplikasi ini melalui <strong>Google Chrome</strong>, <strong>Microsoft Edge</strong>, atau <strong>Chrome Android</strong>. Anda tetap bisa menempel (paste) teks di kolom bawah untuk dirangkum otomatis.
            </p>
          </div>
        </div>
      )}

      {/* Runtime Error Alert */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start justify-between gap-3 text-rose-900">
          <div className="flex items-start gap-2.5 text-xs">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <p className="font-medium leading-relaxed">{errorMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-xs font-bold text-rose-700 hover:underline shrink-0 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Main Recorder & Controls Card */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-5">
        {/* Title Input */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-slate-600 mb-1.5">
              Judul Materi / Catatan Belajar
            </label>
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Contoh: Materi Ulumul Qur’an Pertemuan 4 — Asbabun Nuzul"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition"
            />
          </div>

          {/* Live Confidence & Timer Indicator */}
          <div className="flex items-center justify-between md:justify-end gap-2">
            {avgConfidence !== null && (
              <div
                className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center gap-1.5"
                title="Rata-rata tingkat kepercayaan pengenalan suara"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                <span>Akurasi: {avgConfidence}%</span>
              </div>
            )}
            <div
              className={`px-3 py-2 rounded-xl border text-[11px] font-extrabold flex items-center gap-1.5 ${
                isListening
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formatSecondsToTime(recordingSeconds)}</span>
            </div>
          </div>
        </div>

        {/* Center Microphone Control Panel */}
        <div className="bg-gradient-to-b from-emerald-50/60 to-slate-50/70 border border-emerald-100 rounded-3xl p-5 sm:p-6 flex flex-col items-center text-center">
          <div className="relative flex items-center justify-center">
            {isListening && (
              <span
                className={`absolute w-28 h-28 rounded-full ${
                  isSpeechDetected ? 'bg-rose-400/25 animate-ping' : 'bg-emerald-400/20 animate-pulse'
                }`}
              />
            )}
            <button
              type="button"
              onClick={handleToggleListening}
              disabled={!isSupported}
              className={`relative z-10 w-24 h-24 sm:w-28 sm:h-28 rounded-full flex items-center justify-center transition-all duration-300 shadow-xl cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                isListening
                  ? 'bg-rose-500 hover:bg-rose-600 text-white ring-8 ring-rose-200/80'
                  : 'bg-gradient-to-tr from-emerald-600 to-teal-500 hover:scale-105 text-white ring-8 ring-emerald-100'
              }`}
              aria-label={isListening ? 'Hentikan pengenalan suara' : 'Mulai pengenalan suara'}
            >
              {isListening ? (
                <Square className="w-9 h-9 fill-white" />
              ) : (
                <Mic className="w-11 h-11" />
              )}
            </button>
          </div>

          {/* Voice Status & Animated Bars */}
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-center gap-2">
              {isListening && (
                <div className="flex items-end gap-0.5 h-4" aria-hidden="true">
                  <span
                    className={`w-1 rounded-full bg-emerald-600 transition-all duration-150 ${
                      isSpeechDetected ? 'h-4 animate-bounce' : 'h-1.5'
                    }`}
                  />
                  <span
                    className={`w-1 rounded-full bg-emerald-500 transition-all duration-150 ${
                      isSpeechDetected ? 'h-3 animate-bounce [animation-delay:100ms]' : 'h-2'
                    }`}
                  />
                  <span
                    className={`w-1 rounded-full bg-teal-600 transition-all duration-150 ${
                      isSpeechDetected ? 'h-4 animate-bounce [animation-delay:200ms]' : 'h-1.5'
                    }`}
                  />
                  <span
                    className={`w-1 rounded-full bg-emerald-500 transition-all duration-150 ${
                      isSpeechDetected ? 'h-2.5 animate-bounce [animation-delay:75ms]' : 'h-1'
                    }`}
                  />
                </div>
              )}
              <p className="font-extrabold text-sm text-slate-800">
                {isReconnecting
                  ? 'Menyambung ulang mikrofon...'
                  : isListening
                    ? isSpeechDetected
                      ? 'Suara terdeteksi — sedang menuliskan teks...'
                      : 'Mendengarkan... Silakan mulai berbicara'
                    : 'Tekan Mikrofon untuk Mulai Bicara'}
              </p>
            </div>
            <p className="text-[11px] text-slate-500">
              {isListening
                ? 'Otomatis terus mendengarkan meski ada jeda napas. Tekan tombol merah saat selesai.'
                : `Bahasa aktif: ${selectedLangObj.label} • Teks langsung tampil dan bisa langsung disalin`}
            </p>
          </div>

          {/* Live Interim Speech Preview Pill */}
          {isListening && interimText && (
            <div className="mt-4 w-full max-w-2xl bg-white border border-emerald-200 rounded-2xl px-4 py-2.5 text-left shadow-xs">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 mb-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>Sedang diucapkan (Real-time)</span>
              </div>
              <p
                dir={selectedLangObj.dir}
                className="text-xs sm:text-sm text-slate-700 italic leading-relaxed"
              >
                “{interimText}”
              </p>
            </div>
          )}

          {/* Quick In-Session Paragraph Button */}
          {isListening && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleInsertParagraphBreak}
                className="px-3 py-1.5 bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
              >
                <CornerDownLeft className="w-3.5 h-3.5" />
                <span>Buat Paragraf Baru</span>
              </button>
            </div>
          )}
        </div>

        {/* Accuracy & Formatting Options Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:border-emerald-300 transition">
            <div>
              <p className="text-xs font-bold text-slate-800">Tanda Baca Otomatis</p>
              <p className="text-[10px] text-slate-500">Kapital awal kalimat, titik &amp; tanda tanya</p>
            </div>
            <input
              type="checkbox"
              checked={autoPunctuate}
              onChange={(e) => setAutoPunctuate(e.target.checked)}
              className="w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:border-emerald-300 transition">
            <div>
              <p className="text-xs font-bold text-slate-800">Paragraf Saat Jeda</p>
              <p className="text-[10px] text-slate-500">Pisah paragraf saat diam &gt; 5 detik</p>
            </div>
            <input
              type="checkbox"
              checked={autoParagraphPause}
              onChange={(e) => setAutoParagraphPause(e.target.checked)}
              className="w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:border-emerald-300 transition">
            <div>
              <p className="text-xs font-bold text-slate-800">Perintah Tanda Baca</p>
              <p className="text-[10px] text-slate-500">Ucap “koma”, “titik”, “baris baru”</p>
            </div>
            <input
              type="checkbox"
              checked={voiceCommands}
              onChange={(e) => setVoiceCommands(e.target.checked)}
              className="w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
            />
          </label>
        </div>

        {/* Collapsible Accuracy Tips */}
        <div className="border border-emerald-100 rounded-2xl overflow-hidden bg-emerald-50/40">
          <button
            type="button"
            onClick={() => setShowTips((prev) => !prev)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-bold text-emerald-900 hover:bg-emerald-50 transition cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Info className="w-4 h-4 text-emerald-600" />
              <span>Tips Agar Hasil Suara ke Teks Sangat Akurat</span>
            </span>
            {showTips ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showTips && (
            <ul className="px-4 pb-3.5 pt-1 text-[11px] text-emerald-950/90 space-y-1.5 list-disc list-inside leading-relaxed">
              <li>Berbicara dengan intonasi jelas, kecepatan normal, dan jarak mikrofon sekitar 15–30 cm.</li>
              <li>Pilih bahasa yang sesuai dengan materi (Indonesia, Inggris, Arab, atau Sunda).</li>
              <li>Kurangi kebisingan latar belakang agar sistem menangkap istilah akademik/keislaman dengan tepat.</li>
              <li>Setelah selesai, tekan tombol <strong>Rapikan Teks</strong> untuk memastikan huruf kapital dan tanda baca sempurna sebelum disalin.</li>
            </ul>
          )}
        </div>
      </div>

      {/* Transcript Editor + Copy Actions Card */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-sm sm:text-base text-slate-900">
                Hasil Teks Transkrip
              </h2>
              <p className="text-[11px] text-slate-500">
                {textStats.wordCount} kata • {textStats.sentenceCount} kalimat • {textStats.charCount} karakter
                {textStats.wordCount > 0 ? ` • Estimasi baca ${textStats.readingMinutes} mnt` : ''}
              </p>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyTranscript}
              disabled={!combinedDisplayText.trim()}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                copiedKey === 'transcript'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {copiedKey === 'transcript' ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Teks Tersalin!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Salin Teks</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleCleanText}
              disabled={!transcript.trim()}
              className="px-3 py-2 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              title="Rapikan tanda baca dan huruf kapital"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Rapikan</span>
            </button>

            <button
              type="button"
              onClick={handleSaveNote}
              disabled={!combinedDisplayText.trim()}
              className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Simpan</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadTxt}
              disabled={!combinedDisplayText.trim()}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              title="Unduh sebagai file .txt"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">.TXT</span>
            </button>

            <button
              type="button"
              onClick={handleClearTranscript}
              disabled={!combinedDisplayText.trim()}
              className="p-2 text-rose-600 hover:bg-rose-50 rounded-xl transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="Bersihkan teks"
              aria-label="Bersihkan teks"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Editable Transcript Textarea */}
        <div className="relative">
          <textarea
            value={transcript}
            onChange={(e) => {
              transcriptRef.current = e.target.value;
              setTranscript(e.target.value);
            }}
            dir={selectedLangObj.dir}
            rows={8}
            placeholder="Hasil suara yang Anda ucapkan akan muncul secara otomatis di sini. Anda juga bisa mengedit langsung atau menempelkan teks materi belajar untuk dirangkum..."
            className="w-full p-4 bg-slate-50/70 focus:bg-white border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 rounded-2xl text-sm text-slate-800 leading-relaxed outline-none transition resize-y"
          />
          {interimText && (
            <div className="mt-2 px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse shrink-0" />
              <span className="truncate">Menambahkan: {interimText}</span>
            </div>
          )}
        </div>
      </div>

      {/* Automatic Study Summary Card */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <ListChecks className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-extrabold text-sm sm:text-base text-slate-900">
                Rangkuman Poin Materi Belajar
              </h2>
              <p className="text-[11px] text-slate-500">
                Otomatis mengekstrak poin penting &amp; kata kunci dari transkrip suara Anda
              </p>
            </div>
          </div>

          {/* Summary Density Switcher */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl self-start sm:self-auto">
            {(['ringkas', 'sedang', 'lengkap'] as SummaryDensity[]).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => setSummaryDensity(level)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold capitalize transition cursor-pointer ${
                  summaryDensity === level
                    ? 'bg-white text-emerald-800 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {level}
              </button>
            ))}
          </div>
        </div>

        {studySummary.bullets.length === 0 ? (
          <div className="py-8 px-4 text-center rounded-2xl bg-slate-50 border border-dashed border-slate-200 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs font-bold text-slate-600">
              Rangkuman materi akan muncul otomatis di sini
            </p>
            <p className="text-[11px] text-slate-400 max-w-md mx-auto">
              Rekam penjelasan materi belajar Anda dengan mikrofon di atas, dan sistem akan langsung menyusun poin-poin intisari yang siap disalin.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Keywords */}
            {studySummary.keywords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-500 mr-1">Kata Kunci:</span>
                {studySummary.keywords.map((kw) => (
                  <span
                    key={kw}
                    className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold"
                  >
                    #{kw}
                  </span>
                ))}
              </div>
            )}

            {/* Bullet Points List */}
            <ol
              dir={selectedLangObj.dir}
              className="space-y-2.5 bg-emerald-50/40 border border-emerald-100 rounded-2xl p-4"
            >
              {studySummary.bullets.map((point, index) => (
                <li
                  key={`${index}-${point.slice(0, 20)}`}
                  className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-800 leading-relaxed"
                >
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {index + 1}
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ol>

            {/* Copy Summary Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopySummary}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                {copiedKey === 'summary' ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Ringkasan Tersalin!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Salin Ringkasan Poin</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleCopyAllFormatted}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'full' ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>Lengkap Tersalin!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Salin Ringkasan + Transkrip Lengkap</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Saved Study Notes History */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-extrabold text-sm sm:text-base text-slate-900">
              Riwayat Catatan Belajar Tersimpan ({savedNotes.length})
            </h2>
            <p className="text-[11px] text-slate-500">
              Tersimpan aman di perangkat Anda agar mudah dibuka &amp; disalin kapan saja
            </p>
          </div>
        </div>

        {savedNotes.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6 bg-slate-50 rounded-2xl border border-slate-100">
            Belum ada catatan tersimpan. Klik tombol <strong>Simpan</strong> setelah merekam materi belajar.
          </p>
        ) : (
          <div className="space-y-3">
            {savedNotes.map((note) => {
              const langTag =
                LANGUAGE_OPTIONS.find((l) => l.code === note.lang)?.short || 'ID';
              return (
                <div
                  key={note.id}
                  className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 hover:border-emerald-200 transition space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                          {langTag}
                        </span>
                        <h3 className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                          {note.title}
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {formatDateTime(note.createdAt)} • {note.wordCount} kata
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          triggerCopy(
                            `note-${note.id}`,
                            note.transcript,
                            `Teks "${note.title}" berhasil disalin!`
                          )
                        }
                        className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === `note-${note.id}` ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleLoadNote(note)}
                        className="px-2.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-bold transition cursor-pointer"
                      >
                        Buka
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note.id)}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                        title="Hapus catatan"
                        aria-label="Hapus catatan"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    {note.transcript}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
