import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppStore } from '@/services/store/appStore';
import {
  Trophy,
  Crown,
  Medal,
  Award,
  Sparkles,
  Search,
  ChevronRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Star,
  Users,
  TrendingUp,
  Plus,
  X,
  ArrowUp,
  BellRing,
  Radio
} from 'lucide-react';
import { calculateMemberJuzProgress, getJuzForAyah } from '@/utils/quranJuz';
import { formatDateTime, formatShortDate } from '@/utils/formatters';
import { MemorizationSubmission, UserProfile } from '@/types';

type SortMode = 'ayat' | 'juz' | 'nilai';
type PeriodMode = 'all' | 'month';

interface RankedMember {
  user: UserProfile;
  rank: number;
  totalVerifiedAyahs: number;
  verifiedJuzCount: number;
  verifiedJuzList: number[];
  inProgressJuzCount: number;
  totalApprovedSubmissions: number;
  totalPendingSubmissions: number;
  totalPendingAyahs: number;
  avgScore: number | null;
  scoredCount: number;
  recentApproved: MemorizationSubmission[];
  recentPending: MemorizationSubmission[];
  allApproved: MemorizationSubmission[];
  latestSubmission: MemorizationSubmission | null;
  latestActivityAt: string | null;
}

const getInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'IQ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

const MemberAvatar: React.FC<{
  user: UserProfile;
  className?: string;
  textClassName?: string;
}> = ({ user, className = 'w-11 h-11', textClassName = 'text-sm' }) => {
  const [imgError, setImgError] = useState(false);

  if (user.photoURL && !imgError) {
    return (
      <img
        src={user.photoURL}
        alt={user.fullName}
        onError={() => setImgError(true)}
        className={`${className} rounded-full object-cover shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${className} rounded-full bg-gradient-to-br from-emerald-600 to-teal-700 text-white font-extrabold flex items-center justify-center shrink-0 ${textClassName}`}
      aria-label={user.fullName}
    >
      {getInitials(user.fullName)}
    </div>
  );
};

export const PeringkatHafalanPage: React.FC = () => {
  const { allUsers, submissions, currentUser, isFirebaseLive } = useAppStore();

  const [sortMode, setSortMode] = useState<SortMode>('ayat');
  const [periodMode, setPeriodMode] = useState<PeriodMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMember, setSelectedMember] = useState<RankedMember | null>(null);
  const [liveToast, setLiveToast] = useState<MemorizationSubmission | null>(null);
  const prevSubSnapshotRef = useRef<Map<string, string> | null>(null);

  const [{ currentYear, currentMonth }] = useState(() => {
    const now = new Date();
    return { currentYear: now.getFullYear(), currentMonth: now.getMonth() };
  });

  // Detect real-time submission additions or verifications while page is open
  useEffect(() => {
    const nextSnapshot = new Map<string, string>();
    submissions.forEach((s) => {
      nextSnapshot.set(s.id, `${s.status}:${s.reviewedAt || s.submittedAt}`);
    });

    if (prevSubSnapshotRef.current !== null) {
      const prevMap = prevSubSnapshotRef.current;
      const changed = submissions.find((s) => {
        const prevSig = prevMap.get(s.id);
        const curSig = nextSnapshot.get(s.id);
        return prevSig !== curSig;
      });
      if (changed) {
        setLiveToast(changed);
      }
    }
    prevSubSnapshotRef.current = nextSnapshot;
  }, [submissions]);

  useEffect(() => {
    if (!liveToast) return;
    const t = window.setTimeout(() => setLiveToast(null), 7000);
    return () => window.clearTimeout(t);
  }, [liveToast]);

  // Filter submissions by selected period
  const scopedSubmissions = useMemo(() => {
    if (periodMode === 'all') return submissions;

    return submissions.filter((s) => {
      const refDate = new Date(s.reviewedAt || s.submittedAt);
      return refDate.getFullYear() === currentYear && refDate.getMonth() === currentMonth;
    });
  }, [submissions, periodMode, currentYear, currentMonth]);

  // Build ranked leaderboard for all members (excluding admin mentors)
  const rankedMembers = useMemo<RankedMember[]>(() => {
    const memberMap = new Map<string, UserProfile>();

    allUsers.forEach((u) => {
      if (u.role !== 'admin') {
        memberMap.set(u.uid, u);
      }
    });

    // Include any member found in submissions who may not yet be in allUsers
    scopedSubmissions.forEach((sub) => {
      if (!memberMap.has(sub.memberId)) {
        const existingUser = allUsers.find((u) => u.uid === sub.memberId);
        if (existingUser?.role === 'admin') return;
        memberMap.set(sub.memberId, {
          uid: sub.memberId,
          fullName: sub.memberName || 'Santri IQ UNINUS',
          email: '',
          phoneNumber: '',
          nim: sub.memberNim || '-',
          programStudi: 'Anggota IQ UNINUS',
          angkatan: '-',
          role: 'member',
          membershipStatus: 'approved',
          createdAt: sub.submittedAt,
          updatedAt: sub.submittedAt
        });
      }
    });

    const entries: Omit<RankedMember, 'rank'>[] = [];

    memberMap.forEach((user, uid) => {
      const userSubs = scopedSubmissions.filter((s) => s.memberId === uid);
      const {
        verifiedJuzList,
        inProgressJuzList,
        totalVerifiedAyahs,
        totalApprovedSubmissions
      } = calculateMemberJuzProgress(userSubs);

      const allApproved = userSubs
        .filter((s) => s.status === 'diterima')
        .sort(
          (a, b) =>
            new Date(b.reviewedAt || b.submittedAt).getTime() -
            new Date(a.reviewedAt || a.submittedAt).getTime()
        );

      const pendingSubs = userSubs
        .filter(
          (s) =>
            s.status === 'menunggu' ||
            s.status === 'sedang_diperiksa' ||
            s.status === 'perlu_perbaikan'
        )
        .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

      const pendingCount = pendingSubs.length;
      const totalPendingAyahs = pendingSubs.reduce(
        (acc, curr) => acc + Math.abs(curr.endAyah - curr.startAyah) + 1,
        0
      );

      // Average score across evaluated approved submissions
      const scoredValues: number[] = [];
      allApproved.forEach((s) => {
        const parts = [s.fluencyScore, s.tajwidScore, s.makhrajScore].filter(
          (v): v is number => typeof v === 'number' && !Number.isNaN(v)
        );
        if (parts.length > 0) {
          scoredValues.push(parts.reduce((a, b) => a + b, 0) / parts.length);
        }
      });

      const avgScore =
        scoredValues.length > 0
          ? Math.round((scoredValues.reduce((a, b) => a + b, 0) / scoredValues.length) * 10) / 10
          : null;

      const sortedAllUserSubs = [...userSubs].sort(
        (a, b) =>
          new Date(b.reviewedAt || b.submittedAt).getTime() -
          new Date(a.reviewedAt || a.submittedAt).getTime()
      );
      const latestSubmission = sortedAllUserSubs[0] || null;

      const latestActivityAt =
        allApproved[0]?.reviewedAt ||
        allApproved[0]?.submittedAt ||
        userSubs[0]?.submittedAt ||
        null;

      entries.push({
        user,
        totalVerifiedAyahs,
        verifiedJuzCount: verifiedJuzList.length,
        verifiedJuzList,
        inProgressJuzCount: inProgressJuzList.length,
        totalApprovedSubmissions,
        totalPendingSubmissions: pendingCount,
        totalPendingAyahs,
        avgScore,
        scoredCount: scoredValues.length,
        recentApproved: allApproved.slice(0, 5),
        recentPending: pendingSubs.slice(0, 5),
        allApproved,
        latestSubmission,
        latestActivityAt
      });
    });

    entries.sort((a, b) => {
      if (sortMode === 'juz') {
        if (b.verifiedJuzCount !== a.verifiedJuzCount) {
          return b.verifiedJuzCount - a.verifiedJuzCount;
        }
        if (b.totalVerifiedAyahs !== a.totalVerifiedAyahs) {
          return b.totalVerifiedAyahs - a.totalVerifiedAyahs;
        }
      } else if (sortMode === 'nilai') {
        const aHasScore = a.avgScore !== null;
        const bHasScore = b.avgScore !== null;
        if (aHasScore !== bHasScore) return bHasScore ? 1 : -1;
        if ((b.avgScore ?? 0) !== (a.avgScore ?? 0)) {
          return (b.avgScore ?? 0) - (a.avgScore ?? 0);
        }
        if (b.totalVerifiedAyahs !== a.totalVerifiedAyahs) {
          return b.totalVerifiedAyahs - a.totalVerifiedAyahs;
        }
      } else {
        if (b.totalVerifiedAyahs !== a.totalVerifiedAyahs) {
          return b.totalVerifiedAyahs - a.totalVerifiedAyahs;
        }
        if (b.verifiedJuzCount !== a.verifiedJuzCount) {
          return b.verifiedJuzCount - a.verifiedJuzCount;
        }
      }

      if (b.totalApprovedSubmissions !== a.totalApprovedSubmissions) {
        return b.totalApprovedSubmissions - a.totalApprovedSubmissions;
      }
      if ((b.avgScore ?? -1) !== (a.avgScore ?? -1)) {
        return (b.avgScore ?? -1) - (a.avgScore ?? -1);
      }
      if (b.totalPendingSubmissions !== a.totalPendingSubmissions) {
        return b.totalPendingSubmissions - a.totalPendingSubmissions;
      }
      return a.user.fullName.localeCompare(b.user.fullName, 'id');
    });

    return entries.map((entry, idx) => ({
      ...entry,
      rank: idx + 1
    }));
  }, [allUsers, scopedSubmissions, sortMode]);

  // Community KPIs
  const totalCommunityAyahs = useMemo(
    () => rankedMembers.reduce((acc, m) => acc + m.totalVerifiedAyahs, 0),
    [rankedMembers]
  );
  const activeMemorizersCount = useMemo(
    () => rankedMembers.filter((m) => m.totalVerifiedAyahs > 0).length,
    [rankedMembers]
  );

  // Metric helper for active sort mode
  const getPrimaryMetric = (m: RankedMember) => {
    if (sortMode === 'juz') {
      return { value: `${m.verifiedJuzCount}`, unit: 'Juz', numeric: m.verifiedJuzCount };
    }
    if (sortMode === 'nilai') {
      return {
        value: m.avgScore !== null ? `${m.avgScore}` : '-',
        unit: m.avgScore !== null ? 'Poin' : '',
        numeric: m.avgScore ?? 0
      };
    }
    return { value: `${m.totalVerifiedAyahs}`, unit: 'Ayat', numeric: m.totalVerifiedAyahs };
  };

  const leaderMetricValue = rankedMembers.length > 0 ? Math.max(1, getPrimaryMetric(rankedMembers[0]).numeric) : 1;

  // Real-time feed of latest submissions across all members (both verified & newly submitted)
  const latestFeedSubmissions = useMemo(() => {
    return [...scopedSubmissions]
      .sort(
        (a, b) =>
          new Date(b.reviewedAt || b.submittedAt).getTime() -
          new Date(a.reviewedAt || a.submittedAt).getTime()
      )
      .slice(0, 6);
  }, [scopedSubmissions]);

  // Filtered view for search
  const isSearching = searchQuery.trim().length > 0;
  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rankedMembers;
    return rankedMembers.filter(
      (m) =>
        m.user.fullName.toLowerCase().includes(q) ||
        (m.user.programStudi || '').toLowerCase().includes(q) ||
        (m.user.angkatan || '').toLowerCase().includes(q)
    );
  }, [rankedMembers, searchQuery]);

  // Top 3 podium (only shown when not searching and only for members with verified progress)
  const podiumEligible = useMemo(() => {
    if (sortMode === 'nilai') {
      return rankedMembers.filter((m) => m.avgScore !== null);
    }
    return rankedMembers.filter((m) => m.totalVerifiedAyahs > 0);
  }, [rankedMembers, sortMode]);

  const hasAnyVerified = activeMemorizersCount > 0;
  const topThree = useMemo(
    () => (!isSearching && podiumEligible.length > 0 ? podiumEligible.slice(0, 3) : []),
    [isSearching, podiumEligible]
  );
  const topThreeIds = useMemo(() => new Set(topThree.map((m) => m.user.uid)), [topThree]);
  const restOfList = isSearching
    ? filteredMembers
    : rankedMembers.filter((m) => !topThreeIds.has(m.user.uid));

  // Current user's standing
  const myRankData = currentUser
    ? rankedMembers.find((m) => m.user.uid === currentUser.uid) || null
    : null;
  const memberAboveMe =
    myRankData && myRankData.rank > 1
      ? rankedMembers.find((m) => m.rank === myRankData.rank - 1) || null
      : null;

  const getGapText = (): string => {
    if (!myRankData) return '';
    if (myRankData.totalVerifiedAyahs === 0) {
      return 'Mulai setoran hafalan pertama Anda untuk masuk papan peringkat.';
    }
    if (myRankData.rank === 1) {
      return 'MasyaAllah! Anda berada di peringkat #1. Pertahankan & terus murojaah!';
    }
    if (!memberAboveMe) return '';

    if (sortMode === 'juz') {
      const diff = memberAboveMe.verifiedJuzCount - myRankData.verifiedJuzCount;
      return diff > 0
        ? `Tambah ${diff} Juz lagi untuk menyamai peringkat #${memberAboveMe.rank}`
        : `Hampir menyalip peringkat #${memberAboveMe.rank}!`;
    }
    if (sortMode === 'nilai') {
      const diff =
        memberAboveMe.avgScore !== null && myRankData.avgScore !== null
          ? Math.round((memberAboveMe.avgScore - myRankData.avgScore) * 10) / 10
          : 0;
      return diff > 0
        ? `Tingkatkan rata-rata +${diff} poin untuk mengejar peringkat #${memberAboveMe.rank}`
        : `Nilai sangat kompetitif! Pertahankan kualitas bacaan.`;
    }
    const diff = memberAboveMe.totalVerifiedAyahs - myRankData.totalVerifiedAyahs;
    return diff > 0
      ? `Hanya butuh +${diff} ayat lagi untuk menyamai peringkat #${memberAboveMe.rank}`
      : `Selisih tipis! Setor hafalan lagi untuk naik ke peringkat #${memberAboveMe.rank}`;
  };

  // Reorder podium display: [2nd, 1st, 3rd]
  const podiumSlots = [
    { member: topThree[1], position: 2 as const },
    { member: topThree[0], position: 1 as const },
    { member: topThree[2], position: 3 as const }
  ];

  const getPodiumStyles = (position: 1 | 2 | 3) => {
    if (position === 1) {
      return {
        card: 'bg-gradient-to-b from-amber-50 via-yellow-50/70 to-white border-amber-300 shadow-lg shadow-amber-200/50 ring-2 ring-amber-300/60',
        pedestal: 'bg-gradient-to-b from-amber-400 to-amber-500 text-amber-950 h-20 sm:h-24',
        avatarRing: 'ring-4 ring-amber-400 shadow-md',
        badge: 'bg-amber-400 text-amber-950 border-amber-500',
        metricText: 'text-amber-800 bg-amber-100 border-amber-200',
        icon: <Crown className="w-5 h-5 sm:w-6 sm:h-6 text-amber-500 drop-shadow-xs" />,
        avatarSize: 'w-16 h-16 sm:w-20 sm:h-20'
      };
    }
    if (position === 2) {
      return {
        card: 'bg-gradient-to-b from-slate-50 to-white border-slate-300 shadow-md shadow-slate-200/50',
        pedestal: 'bg-gradient-to-b from-slate-300 to-slate-400 text-slate-900 h-14 sm:h-16',
        avatarRing: 'ring-3 ring-slate-300 shadow-sm',
        badge: 'bg-slate-200 text-slate-800 border-slate-300',
        metricText: 'text-slate-700 bg-slate-100 border-slate-200',
        icon: <Medal className="w-4 h-4 sm:w-5 sm:h-5 text-slate-500" />,
        avatarSize: 'w-13 h-13 sm:w-16 sm:h-16'
      };
    }
    return {
      card: 'bg-gradient-to-b from-orange-50/80 to-white border-orange-200 shadow-md shadow-orange-100/60',
      pedestal: 'bg-gradient-to-b from-orange-300 to-amber-600/80 text-white h-11 sm:h-13',
      avatarRing: 'ring-3 ring-orange-300 shadow-sm',
      badge: 'bg-orange-200 text-orange-950 border-orange-300',
      metricText: 'text-orange-800 bg-orange-100 border-orange-200',
      icon: <Award className="w-4 h-4 sm:w-5 sm:h-5 text-orange-600" />,
      avatarSize: 'w-12 h-12 sm:w-15 sm:h-15'
    };
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-800 via-emerald-700 to-teal-900 p-6 sm:p-7 text-white shadow-xl">
        <div className="absolute -right-10 -top-10 w-52 h-52 bg-amber-300/15 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -left-8 -bottom-10 w-44 h-44 bg-emerald-400/15 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-amber-200 text-[11px] font-bold">
                <Trophy className="w-3.5 h-3.5 text-amber-300" />
                <span>Motivasi Ahlul Qur’an</span>
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/25 border border-emerald-300/30 text-emerald-100 text-[10px] font-bold">
                <Radio className="w-3 h-3 text-emerald-300 animate-pulse" />
                <span>{isFirebaseLive ? 'Real-Time Sync' : 'Mode Lokal'}</span>
              </div>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
              Papan Peringkat Hafalan
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 leading-relaxed">
              &ldquo;Sebaik-baik kalian adalah orang yang mempelajari Al-Qur’an dan mengajarkannya.&rdquo;
              <span className="block text-[11px] text-emerald-200/80 font-semibold mt-0.5">
                — HR. Bukhari • Fastabiqul Khairat (Berlomba-lomba dalam kebaikan)
              </span>
            </p>
          </div>

          <Link
            to="/setor-hafalan"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-400 hover:bg-amber-300 text-emerald-950 font-extrabold rounded-2xl text-xs shadow-lg transition shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Setor Hafalan</span>
          </Link>
        </div>

        {/* Summary KPIs inside Hero */}
        <div className="relative z-10 grid grid-cols-3 gap-2.5 sm:gap-4 mt-5 pt-4 border-t border-white/15">
          <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-3 border border-white/10">
            <div className="flex items-center gap-1.5 text-emerald-200 text-[10px] sm:text-[11px] font-semibold">
              <Users className="w-3.5 h-3.5" />
              <span>Total Santri</span>
            </div>
            <p className="text-lg sm:text-2xl font-black mt-0.5">{rankedMembers.length}</p>
          </div>
          <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-3 border border-white/10">
            <div className="flex items-center gap-1.5 text-emerald-200 text-[10px] sm:text-[11px] font-semibold">
              <BookOpen className="w-3.5 h-3.5" />
              <span>Ayat Disahkan</span>
            </div>
            <p className="text-lg sm:text-2xl font-black mt-0.5 text-amber-300">
              {totalCommunityAyahs}
            </p>
          </div>
          <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-3 border border-white/10">
            <div className="flex items-center gap-1.5 text-emerald-200 text-[10px] sm:text-[11px] font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Aktif Menghafal</span>
            </div>
            <p className="text-lg sm:text-2xl font-black mt-0.5">{activeMemorizersCount}</p>
          </div>
        </div>
      </div>

      {/* Live Toast Notification when a new submission arrives or is approved in real time */}
      {liveToast && (
        <div className="bg-emerald-900 text-white rounded-2xl p-3.5 sm:p-4 shadow-lg border border-emerald-500/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-amber-950 flex items-center justify-center shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">
                Update Hafalan Real-Time
              </p>
              <p className="text-xs font-semibold truncate">
                <strong>{liveToast.memberName}</strong> menyetorkan{' '}
                <strong>
                  {liveToast.surahName} Ayat {liveToast.startAyah}–{liveToast.endAyah}
                </strong>{' '}
                (+{Math.abs(liveToast.endAyah - liveToast.startAyah) + 1} Ayat, Juz{' '}
                {getJuzForAyah(liveToast.surahNumber, liveToast.startAyah)}) •{' '}
                <span className="text-emerald-200">
                  {liveToast.status === 'diterima'
                    ? 'Disahkan'
                    : liveToast.status === 'sedang_diperiksa'
                    ? 'Sedang Diperiksa'
                    : 'Menunggu Verifikasi'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLiveToast(null)}
            className="p-1 rounded-lg text-emerald-200 hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Personal Rank Highlight (Member view) */}
      {myRankData && (
        <div className="bg-white rounded-3xl p-4 sm:p-5 border border-emerald-200/90 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex flex-col items-center justify-center shrink-0 font-black shadow-xs ${
                myRankData.rank === 1 && myRankData.totalVerifiedAyahs > 0
                  ? 'bg-amber-400 text-amber-950'
                  : myRankData.rank === 2 && myRankData.totalVerifiedAyahs > 0
                  ? 'bg-slate-200 text-slate-900'
                  : myRankData.rank === 3 && myRankData.totalVerifiedAyahs > 0
                  ? 'bg-orange-200 text-orange-950'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              <span className="text-[9px] uppercase tracking-wider font-bold opacity-80">Rank</span>
              <span className="text-lg sm:text-xl leading-none">
                #{myRankData.rank}
              </span>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="font-extrabold text-sm text-slate-900 truncate">
                  Posisi Anda: {myRankData.user.fullName}
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                  {myRankData.totalVerifiedAyahs} Ayat • {myRankData.verifiedJuzCount} Juz
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5 flex items-center gap-1">
                {myRankData.rank > 1 && myRankData.totalVerifiedAyahs > 0 && (
                  <ArrowUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span>{getGapText()}</span>
              </p>
            </div>
          </div>

          <Link
            to="/progres-hafalan"
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold transition shrink-0"
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Progres Saya</span>
          </Link>
        </div>
      )}

      {/* Filter & Sort Controls */}
      <div className="bg-white rounded-3xl p-4 border border-emerald-100 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Sort tabs */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl overflow-x-auto">
            {[
              { id: 'ayat' as SortMode, label: 'Ayat Terbanyak' },
              { id: 'juz' as SortMode, label: 'Juz Terbanyak' },
              { id: 'nilai' as SortMode, label: 'Nilai Terbaik' }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSortMode(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  sortMode === tab.id
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Period toggle */}
          <div className="flex items-center gap-1 bg-emerald-50 p-1 rounded-2xl border border-emerald-100 self-start md:self-auto">
            {[
              { id: 'all' as PeriodMode, label: 'Semua Waktu' },
              { id: 'month' as PeriodMode, label: 'Bulan Ini' }
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodMode(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  periodMode === p.id
                    ? 'bg-white text-emerald-800 shadow-xs'
                    : 'text-emerald-700/70 hover:text-emerald-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama santri, program studi, atau angkatan..."
            className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              aria-label="Hapus pencarian"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Empty state if selected period has no verified submissions */}
      {periodMode === 'month' && !hasAnyVerified && (
        <div className="bg-white rounded-3xl p-8 border border-dashed border-emerald-200 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
            <Sparkles className="w-7 h-7" />
          </div>
          <div>
            <h3 className="font-extrabold text-sm text-slate-900">
              Belum Ada Hafalan Disahkan Bulan Ini
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Jadilah yang pertama mengisi papan peringkat bulan ini, atau lihat peringkat keseluruhan sepanjang waktu.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPeriodMode('all')}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Lihat Semua Waktu
            </button>
            <Link
              to="/setor-hafalan"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
            >
              + Setor Hafalan
            </Link>
          </div>
        </div>
      )}

      {/* Top 3 Podium (Juara 1, 2, 3) */}
      {topThree.length > 0 && (
        <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                <span>Podium Terbaik (Peringkat 1 – 3)</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ketuk kartu santri untuk melihat rincian capaian hafalan
              </p>
            </div>
            <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
              {periodMode === 'month' ? 'Bulan Ini' : 'Semua Waktu'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-4 items-end pt-3">
            {podiumSlots.map(({ member, position }) => {
              const style = getPodiumStyles(position);
              if (!member) {
                return (
                  <div
                    key={`empty-slot-${position}`}
                    className="flex flex-col items-center justify-end"
                  >
                    <div className="w-full rounded-t-3xl border border-dashed border-slate-200 bg-slate-50/70 p-3 text-center">
                      <p className="text-[10px] font-bold text-slate-400">#{position}</p>
                      <p className="text-[10px] text-slate-400 mt-1">Kosong</p>
                    </div>
                    <div
                      className={`w-full rounded-b-2xl bg-slate-100 flex items-center justify-center font-black text-slate-300 text-lg ${
                        position === 1 ? 'h-20 sm:h-24' : position === 2 ? 'h-14 sm:h-16' : 'h-11 sm:h-13'
                      }`}
                    >
                      {position}
                    </div>
                  </div>
                );
              }

              const metric = getPrimaryMetric(member);
              const isMe = currentUser?.uid === member.user.uid;

              return (
                <button
                  key={member.user.uid}
                  type="button"
                  onClick={() => setSelectedMember(member)}
                  className="flex flex-col items-center text-center group cursor-pointer min-w-0 focus:outline-none"
                >
                  <div
                    className={`w-full rounded-t-3xl border border-b-0 p-2.5 sm:p-4 pt-3 sm:pt-4 transition-transform duration-200 group-hover:-translate-y-1 flex flex-col items-center min-w-0 ${style.card}`}
                  >
                    <div className="mb-1.5">{style.icon}</div>

                    <div className="relative mb-2">
                      <MemberAvatar
                        user={member.user}
                        className={`${style.avatarSize} ${style.avatarRing}`}
                        textClassName={position === 1 ? 'text-lg sm:text-xl' : 'text-sm sm:text-base'}
                      />
                      <span
                        className={`absolute -bottom-1.5 left-1/2 -translate-x-1/2 text-[10px] font-black px-2 py-0.5 rounded-full border shadow-xs ${style.badge}`}
                      >
                        #{position}
                      </span>
                    </div>

                    <div className="mt-1.5 w-full min-w-0">
                      <p className="font-extrabold text-[11px] sm:text-sm text-slate-900 truncate">
                        {member.user.fullName}
                      </p>
                      <p className="text-[9px] sm:text-[11px] text-slate-500 truncate mt-0.5">
                        {member.user.programStudi}
                        {isMe ? ' • Anda' : ''}
                      </p>
                    </div>

                    <div
                      className={`mt-2 px-2 sm:px-2.5 py-1 rounded-xl border font-black text-[11px] sm:text-xs whitespace-nowrap ${style.metricText}`}
                    >
                      {metric.value} {metric.unit}
                    </div>

                    <p className="text-[9px] sm:text-[10px] text-slate-600 font-semibold mt-1.5 truncate w-full">
                      {member.verifiedJuzList.length > 0
                        ? `Juz ${member.verifiedJuzList.slice(0, 3).join(', ')}${member.verifiedJuzList.length > 3 ? '…' : ''}`
                        : `${member.verifiedJuzCount} Juz`}{' '}
                      • {member.totalApprovedSubmissions}x
                    </p>

                    {member.latestSubmission && (
                      <p className="text-[9px] text-slate-500 truncate w-full mt-0.5">
                        {member.latestSubmission.surahName} {member.latestSubmission.startAyah}–
                        {member.latestSubmission.endAyah}
                      </p>
                    )}

                    {member.totalPendingAyahs > 0 && (
                      <span className="mt-1 inline-block text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 truncate max-w-full">
                        +{member.totalPendingAyahs} ayat baru disetor
                      </span>
                    )}
                  </div>

                  {/* Podium Pedestal */}
                  <div
                    className={`w-full rounded-b-2xl flex items-center justify-center font-black text-xl sm:text-3xl shadow-inner ${style.pedestal}`}
                  >
                    {position}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Real-time Submission Notification Feed */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-extrabold text-sm sm:text-base text-slate-900 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-emerald-600" />
              <span>Pemberitahuan Setoran Hafalan Terbaru</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Update real-time sesuai surah, ayat, dan juz yang disetorkan masing-masing santri
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live
          </span>
        </div>

        {latestFeedSubmissions.length === 0 ? (
          <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
            Belum ada setoran hafalan yang tercatat pada periode ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {latestFeedSubmissions.map((sub) => {
              const ayahCount = Math.abs(sub.endAyah - sub.startAyah) + 1;
              const juzNum = getJuzForAyah(sub.surahNumber, sub.startAyah);
              const isApproved = sub.status === 'diterima';
              const isChecking = sub.status === 'sedang_diperiksa';
              const isRevision = sub.status === 'perlu_perbaikan';

              return (
                <div
                  key={sub.id}
                  className="p-3 rounded-2xl bg-slate-50/80 border border-slate-200/80 flex items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-extrabold text-xs text-slate-900 truncate">
                      {sub.memberName}
                    </p>
                    <p className="text-[11px] text-slate-700 font-medium">
                      Surah <strong>{sub.surahName}</strong> Ayat{' '}
                      <strong>
                        {sub.startAyah}–{sub.endAyah}
                      </strong>{' '}
                      <span className="text-emerald-700 font-bold">(+{ayahCount} Ayat)</span>
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Juz {juzNum} • {sub.submissionType === 'murojaah' ? 'Murojaah' : 'Hafalan Baru'} •{' '}
                      {formatDateTime(sub.reviewedAt || sub.submittedAt)}
                    </p>
                  </div>

                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                      isApproved
                        ? 'bg-emerald-100 text-emerald-800'
                        : isChecking
                        ? 'bg-blue-100 text-blue-800'
                        : isRevision
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {isApproved
                      ? 'Disahkan'
                      : isChecking
                      ? 'Diperiksa'
                      : isRevision
                      ? 'Perbaikan'
                      : 'Menunggu'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Full Ranking List (Rank 4+ or Search Results) */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-emerald-100 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-extrabold text-sm sm:text-base text-slate-900">
              {isSearching
                ? `Hasil Pencarian (${restOfList.length})`
                : topThree.length > 0
                ? 'Peringkat 4 dan Seterusnya'
                : 'Daftar Peringkat Santri'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Berdasarkan setoran hafalan yang telah disahkan pembimbing
            </p>
          </div>
          <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100 shrink-0">
            {sortMode === 'ayat'
              ? 'Urut: Ayat'
              : sortMode === 'juz'
              ? 'Urut: Juz'
              : 'Urut: Nilai'}
          </span>
        </div>

        {restOfList.length === 0 ? (
          <div className="py-10 text-center bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 space-y-1.5">
            <Award className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="text-xs font-bold text-slate-600">
              {isSearching
                ? 'Tidak ada santri yang cocok dengan pencarian.'
                : 'Semua santri sudah tampil di Podium 3 Besar!'}
            </p>
            <p className="text-[11px] text-slate-400">
              {isSearching
                ? 'Coba kata kunci nama atau program studi lain.'
                : 'Ajak teman-teman untuk ikut setor hafalan dan meramaikan papan peringkat.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {restOfList.map((member) => {
              const isMe = currentUser?.uid === member.user.uid;
              const metric = getPrimaryMetric(member);
              const progressPct =
                member.totalVerifiedAyahs > 0
                  ? Math.max(6, Math.min(100, Math.round((metric.numeric / leaderMetricValue) * 100)))
                  : 0;

              return (
                <button
                  key={member.user.uid}
                  type="button"
                  onClick={() => setSelectedMember(member)}
                  className={`w-full text-left p-3.5 sm:p-4 rounded-2xl border transition flex items-center gap-3 sm:gap-4 cursor-pointer group ${
                    isMe
                      ? 'bg-emerald-50/80 border-emerald-300 ring-1 ring-emerald-200 hover:bg-emerald-50'
                      : 'bg-slate-50/70 border-slate-200/80 hover:bg-emerald-50/40 hover:border-emerald-200'
                  }`}
                >
                  {/* Rank Badge */}
                  <div
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center font-black text-xs sm:text-sm shrink-0 ${
                      member.rank === 1 && member.totalVerifiedAyahs > 0
                        ? 'bg-amber-400 text-amber-950'
                        : member.rank === 2 && member.totalVerifiedAyahs > 0
                        ? 'bg-slate-300 text-slate-900'
                        : member.rank === 3 && member.totalVerifiedAyahs > 0
                        ? 'bg-orange-300 text-orange-950'
                        : 'bg-white text-slate-700 border border-slate-200'
                    }`}
                  >
                    #{member.rank}
                  </div>

                  {/* Avatar */}
                  <MemberAvatar
                    user={member.user}
                    className="w-10 h-10 sm:w-11 sm:h-11 ring-2 ring-emerald-500/15"
                    textClassName="text-xs sm:text-sm"
                  />

                  {/* Info + Relative Progress Bar */}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <p className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                        {member.user.fullName}
                      </p>
                      {isMe && (
                        <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-full bg-emerald-600 text-white shrink-0">
                          Anda
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-500 truncate">
                      {member.user.programStudi}
                      {member.user.angkatan && member.user.angkatan !== '-'
                        ? ` • Angkatan ${member.user.angkatan}`
                        : ''}
                    </p>

                    {member.totalVerifiedAyahs > 0 ? (
                      <div className="flex items-center gap-2 pt-0.5">
                        <div className="flex-1 h-1.5 bg-slate-200/80 rounded-full overflow-hidden max-w-44">
                          <div
                            className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-slate-500 font-semibold whitespace-nowrap">
                          {member.verifiedJuzCount} Juz • {member.totalApprovedSubmissions} setoran
                        </span>
                      </div>
                    ) : member.totalPendingSubmissions > 0 ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                        <Clock className="w-3 h-3" />
                        {member.totalPendingSubmissions} setoran menunggu verifikasi
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400 italic">
                        Belum ada setoran terverifikasi
                      </span>
                    )}
                  </div>

                  {/* Right Metric Column */}
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <p className="font-black text-xs sm:text-sm text-emerald-800 whitespace-nowrap">
                        {metric.value}{' '}
                        <span className="text-[10px] font-bold text-slate-500">{metric.unit}</span>
                      </p>
                      {sortMode !== 'nilai' && member.avgScore !== null && (
                        <p className="text-[10px] font-semibold text-amber-600 flex items-center justify-end gap-0.5 mt-0.5">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                          <span>{member.avgScore}</span>
                        </p>
                      )}
                      {sortMode === 'nilai' && (
                        <p className="text-[10px] font-semibold text-slate-500 mt-0.5">
                          {member.totalVerifiedAyahs} ayat
                        </p>
                      )}
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 group-hover:translate-x-0.5 transition" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Motivational CTA Footer Card */}
      <div className="bg-gradient-to-r from-emerald-50 via-teal-50/70 to-amber-50/60 border border-emerald-200/80 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-extrabold text-sm text-emerald-950">
              Sedikit Demi Sedikit, Istiqomah Itu Utama
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 max-w-lg">
              Peringkat ini dibuat untuk saling memotivasi dalam kebaikan. Mulailah dari ayat yang mudah, murojaah rutin, dan niatkan lillahi ta’ala.
            </p>
          </div>
        </div>
        <Link
          to="/setor-hafalan"
          className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold shadow-xs transition text-center shrink-0"
        >
          Mulai Setor Sekarang &rarr;
        </Link>
      </div>

      {/* Detail Member Modal */}
      {selectedMember && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedMember(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <MemberAvatar
                  user={selectedMember.user}
                  className="w-14 h-14 ring-2 ring-emerald-200"
                  textClassName="text-base"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                      Peringkat #{selectedMember.rank}
                    </span>
                    {currentUser?.uid === selectedMember.user.uid && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                        Anda
                      </span>
                    )}
                  </div>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 mt-1 truncate">
                    {selectedMember.user.fullName}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {selectedMember.user.programStudi}
                    {selectedMember.user.angkatan && selectedMember.user.angkatan !== '-'
                      ? ` • Angkatan ${selectedMember.user.angkatan}`
                      : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedMember(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                aria-label="Tutup detail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Summary Metrics */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-3 text-center">
                <p className="text-[10px] font-bold text-emerald-700 uppercase">Ayat Mutqin</p>
                <p className="text-lg font-black text-emerald-950 mt-0.5">
                  {selectedMember.totalVerifiedAyahs}
                </p>
              </div>
              <div className="bg-teal-50 border border-teal-100 rounded-2xl p-3 text-center">
                <p className="text-[10px] font-bold text-teal-700 uppercase">Juz Disahkan</p>
                <p className="text-lg font-black text-teal-950 mt-0.5">
                  {selectedMember.verifiedJuzCount}
                </p>
              </div>
              <div className="bg-amber-50 border border-amber-100 rounded-2xl p-3 text-center">
                <p className="text-[10px] font-bold text-amber-700 uppercase">Rata-rata</p>
                <p className="text-lg font-black text-amber-950 mt-0.5">
                  {selectedMember.avgScore !== null ? selectedMember.avgScore : '-'}
                </p>
              </div>
            </div>

            {/* Verified Juz Chips */}
            {selectedMember.verifiedJuzList.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-extrabold text-slate-800">
                  Juz yang Telah Disahkan
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {selectedMember.verifiedJuzList.map((juz) => (
                    <span
                      key={juz}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-[11px] font-bold"
                    >
                      <CheckCircle2 className="w-3 h-3 text-emerald-200" />
                      Juz {juz}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Recent Verified Submissions */}
            <div className="space-y-2">
              <h4 className="text-xs font-extrabold text-slate-800">
                Setoran Terverifikasi Terbaru ({selectedMember.totalApprovedSubmissions})
              </h4>
              {selectedMember.recentApproved.length === 0 ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-center text-xs text-slate-500">
                  Belum ada setoran hafalan yang disahkan pada periode ini.
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedMember.recentApproved.map((sub) => {
                    const count = Math.abs(sub.endAyah - sub.startAyah) + 1;
                    const scoreParts = [sub.fluencyScore, sub.tajwidScore, sub.makhrajScore].filter(
                      (v): v is number => typeof v === 'number' && !Number.isNaN(v)
                    );
                    const subAvg =
                      scoreParts.length > 0
                        ? Math.round(scoreParts.reduce((a, b) => a + b, 0) / scoreParts.length)
                        : null;

                    return (
                      <div
                        key={sub.id}
                        className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-xs text-slate-900 truncate">
                            Surah {sub.surahName} • Ayat {sub.startAyah}–{sub.endAyah}
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            +{count} Ayat • Juz {getJuzForAyah(sub.surahNumber, sub.startAyah)} •{' '}
                            {formatShortDate(sub.reviewedAt || sub.submittedAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {subAvg !== null && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              Nilai {subAvg}
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            {sub.submissionType === 'murojaah' ? 'Murojaah' : 'Hafalan'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Pending Submissions if any */}
            {selectedMember.recentPending.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-extrabold text-amber-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>
                    Setoran Baru Menunggu Verifikasi (+{selectedMember.totalPendingAyahs} Ayat)
                  </span>
                </h4>
                <div className="space-y-2">
                  {selectedMember.recentPending.map((sub) => {
                    const count = Math.abs(sub.endAyah - sub.startAyah) + 1;
                    return (
                      <div
                        key={sub.id}
                        className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-xs text-slate-900 truncate">
                            Surah {sub.surahName} • Ayat {sub.startAyah}–{sub.endAyah}
                          </p>
                          <p className="text-[10px] text-slate-600 mt-0.5">
                            +{count} Ayat • Juz {getJuzForAyah(sub.surahNumber, sub.startAyah)} •{' '}
                            {formatShortDate(sub.submittedAt)}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 shrink-0">
                          {sub.status === 'sedang_diperiksa'
                            ? 'Sedang Diperiksa'
                            : sub.status === 'perlu_perbaikan'
                            ? 'Perlu Perbaikan'
                            : 'Menunggu'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-2 border-t border-slate-100">
              {currentUser?.uid === selectedMember.user.uid ? (
                <Link
                  to="/setor-hafalan"
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold text-center transition shadow-xs"
                >
                  + Tambah Setoran Hafalan
                </Link>
              ) : (
                <Link
                  to="/setor-hafalan"
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold text-center transition shadow-xs"
                >
                  Ikut Setor Hafalan
                </Link>
              )}
              <button
                type="button"
                onClick={() => setSelectedMember(null)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
