import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAppStore } from '@/services/store/appStore';
import { MeetRoom, MeetRoomCategory, MeetRoomMode } from '@/types';
import {
  subscribeMeetRooms,
  subscribeActiveParticipantCounts,
  createMeetRoom,
  updateMeetRoomStatus,
  deleteMeetRoom,
  findMeetRoomByCodeOrId
} from '@/services/meet/meetService';
import {
  Video,
  Plus,
  Users,
  Clock,
  Lock,
  Copy,
  Check,
  Play,
  Square,
  Trash2,
  X,
  Sparkles,
  ExternalLink,
  LogIn,
  Infinity as InfinityIcon,
  Calendar,
  Award,
  Search
} from 'lucide-react';
import { formatDateTime } from '@/utils/formatters';

const CATEGORIES: MeetRoomCategory[] = [
  'Setoran Hafalan',
  'Talaqqi',
  'Murojaah',
  'Kajian',
  'Rapat',
  'Umum'
];

export const RuangMeetPage: React.FC = () => {
  const { currentUser, isAdmin, activities } = useAppStore();
  const navigate = useNavigate();

  const [rooms, setRooms] = useState<MeetRoom[]>([]);
  const [participantCounts, setParticipantCounts] = useState<Record<string, number>>({});
  const [activeTab, setActiveTab] = useState<'live' | 'scheduled' | 'ended' | 'all'>('live');
  const [searchQuery, setSearchQuery] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create room modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formCategory, setFormCategory] = useState<MeetRoomCategory>('Setoran Hafalan');
  const [formRoomMode, setFormRoomMode] = useState<MeetRoomMode>('interaktif');
  const [formMaxParticipants, setFormMaxParticipants] = useState<number>(50);
  const [formStartNow, setFormStartNow] = useState(true);
  const [formScheduledAt, setFormScheduledAt] = useState('');
  const [formPin, setFormPin] = useState('');
  const [formActivityId, setFormActivityId] = useState('');
  const [formExternalUrl, setFormExternalUrl] = useState('');

  useEffect(() => {
    const unsubRooms = subscribeMeetRooms(setRooms);
    const unsubCounts = subscribeActiveParticipantCounts(setParticipantCounts);
    return () => {
      unsubRooms();
      unsubCounts();
    };
  }, []);

  const liveCount = useMemo(() => rooms.filter((r) => r.status === 'live').length, [rooms]);
  const scheduledCount = useMemo(() => rooms.filter((r) => r.status === 'scheduled').length, [rooms]);
  const endedCount = useMemo(() => rooms.filter((r) => r.status === 'ended').length, [rooms]);

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rooms.filter((r) => {
      if (activeTab !== 'all' && r.status !== activeTab) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.hostName.toLowerCase().includes(q)
      );
    });
  }, [rooms, activeTab, searchQuery]);

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const clean = joinCode.trim();
    if (!clean) {
      setJoinError('Masukkan kode ruang terlebih dahulu (contoh: IQ-1234).');
      return;
    }
    const found = await findMeetRoomByCodeOrId(clean);
    if (!found) {
      setJoinError(`Ruang dengan kode "${clean}" tidak ditemukan.`);
      return;
    }
    navigate(`/ruang-meet/${found.id}`);
  };

  const handleCopyInvite = async (room: MeetRoom) => {
    const url = `${window.location.origin}/ruang-meet/${room.id}`;
    const text = `Yuk gabung Ruang Meet IQ UNINUS!\nJudul: ${room.title}\nKode: ${room.code}${room.pin ? `\nPIN: ${room.pin}` : ''}\nLink: ${url}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(room.id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      prompt('Salin undangan ruang meet:', url);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    if (!formTitle.trim()) {
      alert('Judul ruang meet wajib diisi.');
      return;
    }
    setIsSubmitting(true);
    try {
      const created = await createMeetRoom(
        {
          title: formTitle,
          description: formDesc || `Sesi ${formCategory} Ikraamul Qur’an UNINUS (tanpa batas waktu).`,
          category: formCategory,
          roomMode: formRoomMode,
          startImmediately: formStartNow,
          scheduledAt: !formStartNow && formScheduledAt ? new Date(formScheduledAt).toISOString() : undefined,
          pin: formPin,
          activityId: formActivityId || undefined,
          externalUrl: formExternalUrl || undefined,
          maxParticipants: formMaxParticipants
        },
        currentUser
      );
      setShowCreateModal(false);
      setFormTitle('');
      setFormDesc('');
      setFormPin('');
      setFormActivityId('');
      setFormExternalUrl('');
      setFormScheduledAt('');

      if (formStartNow) {
        navigate(`/ruang-meet/${created.id}`);
      } else {
        setActiveTab('scheduled');
      }
    } catch (err) {
      console.error(err);
      alert('Gagal membuat ruang meet. Periksa koneksi internet Anda.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartRoom = async (room: MeetRoom) => {
    await updateMeetRoomStatus(room.id, 'live');
    navigate(`/ruang-meet/${room.id}`);
  };

  const handleEndRoom = async (room: MeetRoom) => {
    if (confirm(`Akhiri sesi "${room.title}"?`)) {
      await updateMeetRoomStatus(room.id, 'ended');
    }
  };

  const handleDeleteRoom = async (room: MeetRoom) => {
    if (confirm(`Hapus ruang meet "${room.title}" secara permanen?`)) {
      await deleteMeetRoom(room.id);
    }
  };

  const canManageRoom = (room: MeetRoom) => isAdmin || currentUser?.uid === room.hostId;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-900 via-teal-800 to-emerald-800 p-6 sm:p-7 text-white shadow-xl">
        <div className="absolute -right-10 -top-10 w-52 h-52 bg-teal-300/15 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -left-8 -bottom-10 w-44 h-44 bg-amber-300/15 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-emerald-100 text-[11px] font-bold">
              <InfinityIcon className="w-3.5 h-3.5 text-amber-300" />
              <span>Gratis • Tanpa Batas Waktu</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
              Ruang Meet IQ UNINUS
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 leading-relaxed">
              Video &amp; audio call langsung di dalam aplikasi tanpa terpotong batas waktu 40–60 menit seperti Zoom/GMeet gratis. Ideal untuk <strong>setoran hafalan</strong>, <strong>talaqqi</strong>, <strong>murojaah</strong>, dan diskusi kajian.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setFormStartNow(true);
              setShowCreateModal(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-amber-400 hover:bg-amber-300 text-emerald-950 font-extrabold rounded-2xl text-xs shadow-lg transition shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Buat Ruang Meet</span>
          </button>
        </div>

        {/* Quick stats */}
        <div className="relative z-10 grid grid-cols-3 gap-2.5 sm:gap-4 mt-5 pt-4 border-t border-white/15">
          <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-3 border border-white/10">
            <span className="text-[10px] sm:text-[11px] text-emerald-200 font-semibold block">
              Live Sekarang
            </span>
            <p className="text-lg sm:text-2xl font-black mt-0.5 flex items-center gap-1.5">
              {liveCount > 0 && <span className="w-2.5 h-2.5 rounded-full bg-rose-400 animate-pulse" />}
              <span>{liveCount}</span>
            </p>
          </div>
          <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-3 border border-white/10">
            <span className="text-[10px] sm:text-[11px] text-emerald-200 font-semibold block">
              Durasi Panggilan
            </span>
            <p className="text-base sm:text-xl font-black mt-0.5 text-amber-300">Unlimited</p>
          </div>
          <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-3 border border-white/10">
            <span className="text-[10px] sm:text-[11px] text-emerald-200 font-semibold block">
              Kapasitas Ruang
            </span>
            <p className="text-base sm:text-xl font-black mt-0.5">40–100+</p>
          </div>
        </div>
      </div>

      {/* Quick Join by Code + Info Tip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <form
          onSubmit={handleJoinByCode}
          className="md:col-span-2 bg-white rounded-3xl p-4 sm:p-5 border border-emerald-100 shadow-xs space-y-2.5"
        >
          <label className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
            <LogIn className="w-4 h-4 text-emerald-600" />
            <span>Gabung Cepat dengan Kode Ruang</span>
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={joinCode}
              onChange={(e) => {
                setJoinCode(e.target.value.toUpperCase());
                setJoinError(null);
              }}
              placeholder="Contoh: IQ-4821"
              className="flex-1 px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-bold tracking-wider text-slate-800 placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
            />
            <button
              type="submit"
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold transition shadow-xs cursor-pointer shrink-0"
            >
              Gabung
            </button>
          </div>
          {joinError && <p className="text-[11px] font-semibold text-rose-600">{joinError}</p>}
        </form>

        <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p className="text-[11px] text-emerald-950 leading-relaxed">
              <strong>40+ Anggota IQ:</strong> Pilih mode <em>Kajian Besar</em> agar peserta masuk sebagai pendengar ringan &amp; tetap bisa Chat / Angkat Tangan.
            </p>
          </div>
          <Link
            to="/setor-hafalan"
            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900"
          >
            <Award className="w-3.5 h-3.5" />
            <span>Buka Form Setor Hafalan &rarr;</span>
          </Link>
        </div>
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl overflow-x-auto">
          {[
            { id: 'live' as const, label: `Live (${liveCount})` },
            { id: 'scheduled' as const, label: `Terjadwal (${scheduledCount})` },
            { id: 'ended' as const, label: `Selesai (${endedCount})` },
            { id: 'all' as const, label: `Semua (${rooms.length})` }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari ruang / kode / host..."
            className="w-full pl-9 pr-3 py-2 rounded-2xl bg-white border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
          />
        </div>
      </div>

      {/* Rooms List */}
      {filteredRooms.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 border border-dashed border-emerald-200 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
            <Video className="w-7 h-7" />
          </div>
          <div>
            <h3 className="font-extrabold text-sm text-slate-900">
              {activeTab === 'live'
                ? 'Belum Ada Ruang Meet yang Live Saat Ini'
                : activeTab === 'scheduled'
                ? 'Belum Ada Jadwal Ruang Meet'
                : 'Belum Ada Data Ruang Meet'}
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Buat ruang baru untuk setoran hafalan, talaqqi, murojaah, atau rapat tanpa batas waktu.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setFormStartNow(activeTab !== 'scheduled');
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Buat Ruang Meet Pertama</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredRooms.map((room) => {
            const pCount = participantCounts[room.id] || 0;
            const linkedAct = room.activityId
              ? activities.find((a) => a.id === room.activityId)
              : null;

            return (
              <div
                key={room.id}
                className={`bg-white rounded-3xl p-5 border shadow-xs flex flex-col justify-between gap-4 transition ${
                  room.status === 'live'
                    ? 'border-emerald-300 ring-1 ring-emerald-200/70'
                    : 'border-slate-200/80'
                }`}
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {room.status === 'live' && (
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" />
                          LIVE
                        </span>
                      )}
                      {room.status === 'scheduled' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800">
                          <Clock className="w-3 h-3" />
                          Terjadwal
                        </span>
                      )}
                      {room.status === 'ended' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          Selesai
                        </span>
                      )}
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/70">
                        {room.category}
                      </span>
                      {room.roomMode === 'kajian_besar' && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-900">
                          Kajian Besar
                        </span>
                      )}
                      {room.pin && (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200"
                          title="Ruang dilindungi PIN"
                        >
                          <Lock className="w-3 h-3" />
                          PIN
                        </span>
                      )}
                    </div>

                    <span className="font-mono text-[11px] font-extrabold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-lg">
                      {room.code}
                    </span>
                  </div>

                  {/* Title & Desc */}
                  <div>
                    <h3 className="font-extrabold text-sm sm:text-base text-slate-900 leading-snug">
                      {room.title}
                    </h3>
                    {room.description && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                        {room.description}
                      </p>
                    )}
                  </div>

                  {/* Meta Info */}
                  <div className="space-y-1.5 text-[11px] text-slate-600 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        Host:{' '}
                        <strong className="text-slate-800">
                          {room.hostName}
                          {room.hostRole === 'admin' ? ' (Pembimbing)' : ''}
                        </strong>
                      </span>
                      {room.status === 'live' && (
                        <span className="inline-flex items-center gap-1 font-bold text-emerald-700 shrink-0">
                          <Users className="w-3.5 h-3.5" />
                          {pCount}/{room.maxParticipants || 50}
                        </span>
                      )}
                    </div>

                    {room.scheduledAt && room.status === 'scheduled' && (
                      <p className="flex items-center gap-1.5 text-blue-700 font-medium">
                        <Calendar className="w-3.5 h-3.5" />
                        {formatDateTime(room.scheduledAt)}
                      </p>
                    )}
                    {room.startedAt && room.status === 'live' && (
                      <p className="flex items-center gap-1.5 text-emerald-700 font-medium">
                        <Clock className="w-3.5 h-3.5" />
                        Dimulai {formatDateTime(room.startedAt)} • Tanpa batas
                      </p>
                    )}
                    {linkedAct && (
                      <p className="text-[10px] font-semibold text-teal-700 bg-teal-50 px-2.5 py-1 rounded-xl border border-teal-100 truncate">
                        Terkait kegiatan: {linkedAct.title}
                      </p>
                    )}
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                  {room.status === 'live' && (
                    <Link
                      to={`/ruang-meet/${room.id}`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold shadow-xs transition"
                    >
                      <Video className="w-4 h-4" />
                      <span>Gabung Ruang</span>
                    </Link>
                  )}

                  {room.status === 'scheduled' && canManageRoom(room) && (
                    <button
                      type="button"
                      onClick={() => handleStartRoom(room)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold shadow-xs transition cursor-pointer"
                    >
                      <Play className="w-4 h-4" />
                      <span>Mulai Sekarang</span>
                    </button>
                  )}

                  {room.status === 'scheduled' && !canManageRoom(room) && (
                    <Link
                      to={`/ruang-meet/${room.id}`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-2xl text-xs font-bold transition"
                    >
                      <Clock className="w-4 h-4" />
                      <span>Lihat Ruang</span>
                    </Link>
                  )}

                  {room.status === 'ended' && canManageRoom(room) && (
                    <button
                      type="button"
                      onClick={() => handleStartRoom(room)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-emerald-50 text-slate-800 hover:text-emerald-800 rounded-2xl text-xs font-bold transition cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Buka Lagi</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCopyInvite(room)}
                    className="p-2.5 rounded-xl bg-slate-100 hover:bg-emerald-50 text-slate-600 hover:text-emerald-700 transition cursor-pointer"
                    title="Salin link & kode undangan"
                  >
                    {copiedId === room.id ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>

                  {room.externalUrl && (
                    <a
                      href={room.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 transition"
                      title="Buka link eksternal (GMeet/Zoom)"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}

                  {canManageRoom(room) && room.status === 'live' && (
                    <button
                      type="button"
                      onClick={() => handleEndRoom(room)}
                      className="p-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 transition cursor-pointer"
                      title="Akhiri sesi meet"
                    >
                      <Square className="w-4 h-4" />
                    </button>
                  )}

                  {canManageRoom(room) && (
                    <button
                      type="button"
                      onClick={() => handleDeleteRoom(room)}
                      className="p-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 transition cursor-pointer"
                      title="Hapus ruang meet"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Room Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowCreateModal(false)}
        >
          <form
            onSubmit={handleCreateRoom}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Tanpa Batas Waktu
                </span>
                <h2 className="text-lg font-extrabold text-slate-900 mt-1">
                  Buat Ruang Meet IQ Baru
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Judul Ruang Meet *
                </label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Misal: Setoran Hafalan Juz 30 Malam Ini"
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Kategori</label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as MeetRoomCategory)}
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    PIN Ruang (Opsional)
                  </label>
                  <input
                    type="text"
                    maxLength={8}
                    value={formPin}
                    onChange={(e) => setFormPin(e.target.value)}
                    placeholder="Kosongkan jika terbuka"
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Keterangan Singkat
                </label>
                <textarea
                  rows={2}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Contoh: Silakan siapkan mushaf sebelum masuk ruang."
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                />
              </div>

              {/* Start Now vs Schedule */}
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-2.5">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setFormStartNow(true)}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                      formStartNow
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-white text-slate-600 border border-slate-200'
                    }`}
                  >
                    Mulai Sekarang (LIVE)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormStartNow(false)}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                      !formStartNow
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-slate-600 border border-slate-200'
                    }`}
                  >
                    Jadwalkan Nanti
                  </button>
                </div>

                {!formStartNow && (
                  <input
                    type="datetime-local"
                    value={formScheduledAt}
                    onChange={(e) => setFormScheduledAt(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                    required
                  />
                )}
              </div>

              {activities.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Hubungkan ke Kegiatan (Opsional)
                  </label>
                  <select
                    value={formActivityId}
                    onChange={(e) => setFormActivityId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs"
                  >
                    <option value="">— Tidak dihubungkan —</option>
                    {activities.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Mode Ruang & Kapasitas (Hingga 100 Peserta) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Mode Ruang
                  </label>
                  <select
                    value={formRoomMode}
                    onChange={(e) => {
                      const mode = e.target.value as MeetRoomMode;
                      setFormRoomMode(mode);
                      if (mode === 'kajian_besar' && formMaxParticipants < 50) {
                        setFormMaxParticipants(50);
                      }
                    }}
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                  >
                    <option value="interaktif">Interaktif (Setoran / Halaqah)</option>
                    <option value="kajian_besar">Kajian Besar (40–100+ Anggota)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Kapasitas Maksimal
                  </label>
                  <select
                    value={formMaxParticipants}
                    onChange={(e) => setFormMaxParticipants(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                  >
                    <option value={10}>10 Peserta (Kelompok Kecil)</option>
                    <option value={25}>25 Peserta (Kelas / Rapat)</option>
                    <option value={50}>50 Peserta (Seluruh Anggota IQ)</option>
                    <option value={100}>100 Peserta (Kajian Akbar)</option>
                  </select>
                </div>
              </div>

              {formRoomMode === 'kajian_besar' && (
                <p className="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-2xl p-2.5 leading-relaxed">
                  Dalam mode <strong>Kajian Besar</strong>, peserta selain host masuk dalam mode <strong>pendengar</strong> (kamera &amp; mic mati) agar hemat kuota &amp; ringan untuk 40+ anggota. Peserta tetap bisa Chat, Angkat Tangan, &amp; menyalakan mic saat dipersilakan.
                </p>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Link Cadangan GMeet / Zoom (Opsional jika semua pakai video HD)
                </label>
                <input
                  type="url"
                  value={formExternalUrl}
                  onChange={(e) => setFormExternalUrl(e.target.value)}
                  placeholder="https://meet.google.com/..."
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-100">
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-2xl text-xs font-bold shadow-md transition cursor-pointer"
              >
                {isSubmitting
                  ? 'Membuat Ruang...'
                  : formStartNow
                  ? 'Buat & Langsung Masuk'
                  : 'Simpan Jadwal Ruang'}
              </button>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl text-xs font-bold transition cursor-pointer"
              >
                Batal
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
