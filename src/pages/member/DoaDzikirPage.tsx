import React, { useEffect, useRef, useState } from 'react';
import { DOA_LIST, DOA_CATEGORIES } from '@/services/quran/doaData';
import { DoaItem } from '@/types';
import {
  Search,
  Sparkles,
  Copy,
  Check,
  RotateCcw,
  Volume2,
  VolumeX,
  Vibrate,
  Minus,
  CheckCircle2,
  CircleDot
} from 'lucide-react';

interface TasbihPreset {
  id: string;
  label: string;
  arabic: string;
  latin: string;
  defaultTarget: number;
}

const TASBIH_PRESETS: TasbihPreset[] = [
  {
    id: 'subhanallah',
    label: 'Subhanallah',
    arabic: 'سُبْحَانَ اللَّهِ',
    latin: 'Maha Suci Allah',
    defaultTarget: 33
  },
  {
    id: 'alhamdulillah',
    label: 'Alhamdulillah',
    arabic: 'الْحَمْدُ لِلَّهِ',
    latin: 'Segala Puji Bagi Allah',
    defaultTarget: 33
  },
  {
    id: 'allahuakbar',
    label: 'Allahu Akbar',
    arabic: 'اللَّهُ أَكْبَرُ',
    latin: 'Allah Maha Besar',
    defaultTarget: 33
  },
  {
    id: 'istighfar',
    label: 'Istighfar',
    arabic: 'أَسْتَغْفِرُ اللَّهَ الْعَظِيمَ',
    latin: 'Aku memohon ampun kepada Allah Yang Maha Agung',
    defaultTarget: 100
  },
  {
    id: 'tahlil',
    label: 'Tahlil',
    arabic: 'لَا إِلَٰهَ إِلَّا اللَّهُ',
    latin: 'Tiada Tuhan selain Allah',
    defaultTarget: 100
  },
  {
    id: 'shalawat',
    label: 'Shalawat',
    arabic: 'اللَّهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ',
    latin: 'Ya Allah, limpahkanlah shalawat atas Nabi Muhammad',
    defaultTarget: 100
  },
  {
    id: 'bebas',
    label: 'Bebas',
    arabic: 'ذِكْرُ اللَّهِ',
    latin: 'Dzikir bebas sesuai niat & kebutuhan',
    defaultTarget: 0
  }
];

const TARGET_OPTIONS = [33, 99, 100, 1000, 0];

const TASBIH_STORAGE_KEY = 'iq_tasbih_digital_v1';

interface TasbihStorageState {
  presetId: string;
  count: number;
  target: number;
  laps: number;
  lifetimeTotal: number;
}

const loadTasbihState = (): TasbihStorageState => {
  try {
    const raw = localStorage.getItem(TASBIH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TasbihStorageState>;
      return {
        presetId: parsed.presetId || 'subhanallah',
        count: typeof parsed.count === 'number' ? parsed.count : 0,
        target: typeof parsed.target === 'number' ? parsed.target : 33,
        laps: typeof parsed.laps === 'number' ? parsed.laps : 0,
        lifetimeTotal: typeof parsed.lifetimeTotal === 'number' ? parsed.lifetimeTotal : 0
      };
    }
  } catch {
    // ignore storage read error
  }
  return {
    presetId: 'subhanallah',
    count: 0,
    target: 33,
    laps: 0,
    lifetimeTotal: 0
  };
};

export const DoaDzikirPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'doa' | 'tasbih'>('doa');
  const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Digital counter states mapped by doa id
  const [counters, setCounters] = useState<Record<string, number>>({});

  // Standalone Tasbih Digital states
  const [initialTasbih] = useState<TasbihStorageState>(() => loadTasbihState());
  const [presetId, setPresetId] = useState<string>(initialTasbih.presetId);
  const [tasbihCount, setTasbihCount] = useState<number>(initialTasbih.count);
  const [tasbihTarget, setTasbihTarget] = useState<number>(initialTasbih.target);
  const [tasbihLaps, setTasbihLaps] = useState<number>(initialTasbih.laps);
  const [lifetimeTotal, setLifetimeTotal] = useState<number>(initialTasbih.lifetimeTotal);
  const [vibrateEnabled, setVibrateEnabled] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(false);
  const [justCompletedTarget, setJustCompletedTarget] = useState<boolean>(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    try {
      const payload: TasbihStorageState = {
        presetId,
        count: tasbihCount,
        target: tasbihTarget,
        laps: tasbihLaps,
        lifetimeTotal
      };
      localStorage.setItem(TASBIH_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota error
    }
  }, [presetId, tasbihCount, tasbihTarget, tasbihLaps, lifetimeTotal]);

  const playClickTone = (isTargetReached: boolean) => {
    if (!soundEnabled) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = isTargetReached ? 880 : 520;
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (isTargetReached ? 0.22 : 0.06));
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (isTargetReached ? 0.22 : 0.06));
    } catch {
      // ignore audio context errors
    }
  };

  const activePreset = TASBIH_PRESETS.find((p) => p.id === presetId) || TASBIH_PRESETS[0];

  const handleTasbihTap = () => {
    let nextCount = tasbihCount + 1;
    let reached = false;

    if (tasbihTarget > 0 && nextCount >= tasbihTarget) {
      if (tasbihCount >= tasbihTarget) {
        // Start next lap automatically after reaching target
        nextCount = 1;
        setJustCompletedTarget(false);
      } else {
        reached = true;
        setTasbihLaps((l) => l + 1);
        setJustCompletedTarget(true);
      }
    } else {
      setJustCompletedTarget(false);
    }

    setTasbihCount(nextCount);
    setLifetimeTotal((t) => t + 1);

    if (vibrateEnabled && 'vibrate' in navigator) {
      navigator.vibrate(reached ? [60, 40, 80] : 30);
    }
    playClickTone(reached);
  };

  const handleTasbihDecrement = () => {
    if (tasbihCount <= 0) return;
    setTasbihCount((c) => Math.max(0, c - 1));
    setLifetimeTotal((t) => Math.max(0, t - 1));
    setJustCompletedTarget(false);
  };

  const handleTasbihReset = () => {
    setTasbihCount(0);
    setJustCompletedTarget(false);
  };

  const handleSelectPreset = (preset: TasbihPreset) => {
    setPresetId(preset.id);
    setTasbihCount(0);
    setTasbihTarget(preset.defaultTarget);
    setJustCompletedTarget(false);
  };

  const filteredDoa = DOA_LIST.filter((doa) => {
    const matchesCat = selectedCategory === 'Semua' || doa.category === selectedCategory;
    const matchesSearch =
      doa.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      doa.translation.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });

  const handleIncrement = (doa: DoaItem) => {
    const current = counters[doa.id] || 0;
    const target = doa.counterTarget || 1;
    if (current < target) {
      setCounters({ ...counters, [doa.id]: current + 1 });
      if ('vibrate' in navigator) {
        navigator.vibrate(40);
      }
    }
  };

  const handleResetCounter = (id: string) => {
    setCounters({ ...counters, [id]: 0 });
  };

  const handleCopy = (doa: DoaItem) => {
    const text = `${doa.title}\n\n${doa.arabic}\n\n${doa.transliteration || ''}\n\nArtinya:\n"${doa.translation}"\n(${doa.reference})`;
    navigator.clipboard.writeText(text);
    setCopiedId(doa.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // SVG progress circle math
  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const progressRatio =
    tasbihTarget > 0 ? Math.min(1, tasbihCount / tasbihTarget) : (tasbihCount % 33) / 33;
  const strokeOffset = circumference * (1 - progressRatio);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
            Doa, Dzikir &amp; Tasbih Digital
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kumpulan doa ma'tsur, wirid sunnah, dan tasbih digital praktis
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('doa')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'doa'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Doa &amp; Dzikir</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tasbih')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'tasbih'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5" />
            <span>Tasbih Digital</span>
          </button>
        </div>
      </div>

      {activeTab === 'tasbih' ? (
        <div className="space-y-5">
          {/* Preset Bacaan Dzikir */}
          <div className="bg-white rounded-3xl p-4 sm:p-5 border border-emerald-100 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-800">Pilih Bacaan Dzikir</span>
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                Total: {lifetimeTotal.toLocaleString('id-ID')}x
              </span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {TASBIH_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    presetId === preset.id
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-50 border border-slate-200 text-slate-700 hover:bg-emerald-50'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Main Interactive Tasbih Card */}
          <div className="bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 text-white rounded-3xl p-6 sm:p-8 shadow-xl space-y-6 relative overflow-hidden">
            <div className="absolute -right-12 -top-12 w-52 h-52 bg-emerald-400/10 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -left-10 -bottom-10 w-44 h-44 bg-amber-300/10 rounded-full blur-2xl pointer-events-none" />

            {/* Top Controls: Target & Feedback */}
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl">
                {TARGET_OPTIONS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTasbihTarget(t);
                      setJustCompletedTarget(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      tasbihTarget === t
                        ? 'bg-amber-400 text-emerald-950 shadow-xs'
                        : 'text-emerald-100 hover:bg-white/10'
                    }`}
                  >
                    {t === 0 ? 'Bebas' : `${t}x`}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setVibrateEnabled((v) => !v)}
                  className={`p-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    vibrateEnabled
                      ? 'bg-white/15 border-white/30 text-white'
                      : 'bg-white/5 border-white/10 text-emerald-300/60'
                  }`}
                  title={vibrateEnabled ? 'Getar aktif' : 'Getar nonaktif'}
                >
                  <Vibrate className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((s) => !s)}
                  className={`p-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                    soundEnabled
                      ? 'bg-white/15 border-white/30 text-white'
                      : 'bg-white/5 border-white/10 text-emerald-300/60'
                  }`}
                  title={soundEnabled ? 'Suara klik aktif' : 'Suara klik nonaktif'}
                >
                  {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Arabic Dzikir Display */}
            <div className="relative z-10 text-center space-y-1.5">
              <p className="font-quran text-3xl sm:text-4xl font-bold text-amber-200 leading-relaxed text-center">
                {activePreset.arabic}
              </p>
              <p className="text-xs sm:text-sm font-bold text-white">{activePreset.label}</p>
              <p className="text-[11px] text-emerald-200/90">{activePreset.latin}</p>
            </div>

            {/* Big Tap Circle with SVG Ring */}
            <div className="relative z-10 flex flex-col items-center justify-center py-2">
              <button
                type="button"
                onClick={handleTasbihTap}
                className="relative w-52 h-52 sm:w-56 sm:h-56 rounded-full flex items-center justify-center cursor-pointer select-none active:scale-95 transition-transform focus:outline-none group"
                aria-label="Ketuk untuk menghitung tasbih"
              >
                <svg className="w-full h-full -rotate-90" viewBox="0 0 200 200">
                  <circle
                    cx="100"
                    cy="100"
                    r={radius}
                    fill="rgba(255,255,255,0.06)"
                    stroke="rgba(255,255,255,0.16)"
                    strokeWidth="12"
                  />
                  <circle
                    cx="100"
                    cy="100"
                    r={radius}
                    fill="transparent"
                    stroke={justCompletedTarget ? '#fbbf24' : '#34d399'}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeOffset}
                    className="transition-all duration-200"
                  />
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-200">
                    Ketuk Dzikir
                  </span>
                  <span className="text-5xl sm:text-6xl font-black tracking-tight tabular-nums mt-1">
                    {tasbihCount}
                  </span>
                  <span className="text-xs font-bold text-amber-300 mt-1">
                    {tasbihTarget > 0 ? `Target ${tasbihTarget}x` : 'Mode Bebas'}
                  </span>
                </div>
              </button>

              {justCompletedTarget && (
                <div className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400 text-emerald-950 text-xs font-extrabold shadow-md">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Alhamdulillah, target {tasbihTarget}x tercapai!</span>
                </div>
              )}
            </div>

            {/* Bottom Actions: Decrement, Laps, Reset */}
            <div className="relative z-10 flex items-center justify-between gap-3 pt-2 border-t border-white/15">
              <button
                type="button"
                onClick={handleTasbihDecrement}
                disabled={tasbihCount <= 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 text-xs font-bold transition cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>Kurangi (-1)</span>
              </button>

              <div className="text-center">
                <span className="text-[10px] uppercase tracking-wider text-emerald-200 block">
                  Putaran
                </span>
                <span className="text-sm font-black text-amber-300">{tasbihLaps}x</span>
              </div>

              <button
                type="button"
                onClick={handleTasbihReset}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/30 text-rose-100 text-xs font-bold transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Quick Banner to Tasbih Digital */}
          <button
            type="button"
            onClick={() => setActiveTab('tasbih')}
            className="w-full text-left flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50/80 to-white border border-emerald-200 hover:border-emerald-400 hover:shadow-sm transition cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CircleDot className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="font-extrabold text-xs sm:text-sm text-emerald-950 truncate">
                  Tasbih Digital IQ UNINUS
                </p>
                <p className="text-[11px] text-slate-600 truncate">
                  Hitung dzikir harian (33x, 99x, 100x, atau bebas) lengkap dengan getar &amp; putaran
                </p>
              </div>
            </div>
            <span className="text-xs font-bold text-emerald-700 shrink-0">Buka &rarr;</span>
          </button>

          {/* Search & Category Pills */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari doa (misal: orang tua, masjid, istighfar)..."
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-2xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 outline-none shadow-2xs"
              />
            </div>

            {/* Categories scrollable */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {DOA_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-white border border-slate-200/80 text-slate-600 hover:bg-emerald-50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Doa Cards List */}
          <div className="space-y-4">
            {filteredDoa.map((doa) => {
              const currentCount = counters[doa.id] || 0;
              const targetCount = doa.counterTarget || 1;
              const isCompleted = currentCount >= targetCount;

              return (
                <div
                  key={doa.id}
                  className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-2xs hover:border-emerald-200 transition space-y-4"
                >
                  {/* Header card */}
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full">
                        {doa.category}
                      </span>
                      <h3 className="font-extrabold text-sm text-slate-900 mt-1">{doa.title}</h3>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleCopy(doa)}
                        className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-50 rounded-xl transition"
                        title="Salin doa"
                      >
                        {copiedId === doa.id ? (
                          <Check className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Arabic Text */}
                  <div className="py-2 text-right">
                    <p className="font-quran text-2xl sm:text-3xl font-bold text-slate-900 leading-loose">
                      {doa.arabic}
                    </p>
                  </div>

                  {/* Transliteration */}
                  {doa.transliteration && (
                    <div className="p-3 bg-emerald-50/40 border border-emerald-100/70 rounded-2xl text-xs text-emerald-950 font-medium italic">
                      {doa.transliteration}
                    </div>
                  )}

                  {/* Translation */}
                  <div>
                    <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-normal">
                      "{doa.translation}"
                    </p>
                    <p className="text-[11px] text-slate-400 font-semibold mt-2">
                      Referensi: {doa.reference}
                    </p>
                  </div>

                  {/* Tasbih Digital Counter if target > 1 */}
                  {targetCount > 1 && (
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleIncrement(doa)}
                          disabled={isCompleted}
                          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                            isCompleted
                              ? 'bg-emerald-100 text-emerald-800 cursor-default'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer'
                          }`}
                        >
                          <span>{isCompleted ? 'Selesai Dibaca' : 'Hitung Dzikir'}</span>
                          <span className="bg-white/20 px-2 py-0.5 rounded-lg text-xs font-mono">
                            {currentCount} / {targetCount}
                          </span>
                        </button>

                        {currentCount > 0 && (
                          <button
                            onClick={() => handleResetCounter(doa.id)}
                            className="p-2 text-slate-400 hover:text-slate-600 rounded-xl transition"
                            title="Ulangi hitungan"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <span className="text-[11px] text-slate-400">
                        Target sunnah: {targetCount} kali
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
