import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAppStore } from '@/services/store/appStore';
import { MeetRoom } from '@/types';
import {
  findMeetRoomByCodeOrId,
  subscribeMeetRoomById,
  updateMeetRoomStatus
} from '@/services/meet/meetService';
import { useWebRTCRoom, RemotePeerState, CLEAN_AUDIO_CONSTRAINTS } from '@/services/meet/useWebRTCRoom';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  MonitorUp,
  Hand,
  MessageSquare,
  Users,
  Copy,
  Check,
  Lock,
  ArrowLeft,
  X,
  SwitchCamera,
  RefreshCw,
  Pin,
  PinOff,
  ExternalLink,
  Infinity as InfinityIcon,
  Square,
  Send as SendIcon,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Expand,
  Shrink,
  Headphones
} from 'lucide-react';
import { formatDateTime } from '@/utils/formatters';
import { SharePresenterModal } from './SharePresenterModal';

const renderTextWithLinks = (text: string): React.ReactNode => {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, idx) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={idx}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="underline text-emerald-300 hover:text-emerald-200 break-all font-semibold"
      >
        {part}
      </a>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
};

const formatDuration = (seconds: number): string => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

const getInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'IQ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

const VideoTile: React.FC<{
  stream: MediaStream | null;
  name: string;
  subtitle?: string;
  photoURL?: string;
  micOn: boolean;
  camOn: boolean;
  handRaised?: boolean;
  screenSharing?: boolean;
  isLocal?: boolean;
  isHost?: boolean;
  isPinned?: boolean;
  previewImageUrl?: string | null;
  connectionState?: RTCPeerConnectionState | 'new';
  onTogglePin?: () => void;
}> = ({
  stream,
  name,
  subtitle,
  photoURL,
  micOn,
  camOn,
  handRaised,
  screenSharing,
  isLocal,
  isHost,
  isPinned,
  previewImageUrl,
  connectionState,
  onTogglePin
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [imgErr, setImgErr] = useState(false);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [hasFrame, setHasFrame] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const trackKey = stream
    ? stream
        .getVideoTracks()
        .map((t) => `${t.id}:${t.readyState}:${t.enabled ? 1 : 0}`)
        .join('|')
    : '';

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const checkFrame = () => {
      setHasFrame(el.videoWidth > 0 && el.videoHeight > 0);
    };

    const handleLoaded = () => {
      checkFrame();
      void el.play().catch(() => {});
    };

    el.addEventListener('loadedmetadata', handleLoaded);
    el.addEventListener('loadeddata', handleLoaded);
    el.addEventListener('canplay', handleLoaded);
    el.addEventListener('playing', checkFrame);
    el.addEventListener('resize', checkFrame);

    if (stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.muted = Boolean(isLocal);
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Retry muted if browser autoplay policy blocks unmuted remote audio, and show unmute button
          if (!isLocal) {
            el.muted = true;
            setAudioBlocked(true);
            void el.play().catch(() => {});
          }
        });
      }
    } else {
      el.srcObject = null;
    }

    const onStreamTrackChange = () => {
      if (stream) {
        el.srcObject = null;
        el.srcObject = stream;
        if (!isLocal) {
          el.muted = false;
        }
        void el.play().catch(() => {});
      }
      checkFrame();
    };

    stream?.addEventListener('addtrack', onStreamTrackChange);
    stream?.addEventListener('removetrack', onStreamTrackChange);

    return () => {
      el.removeEventListener('loadedmetadata', handleLoaded);
      el.removeEventListener('loadeddata', handleLoaded);
      el.removeEventListener('canplay', handleLoaded);
      el.removeEventListener('playing', checkFrame);
      el.removeEventListener('resize', checkFrame);
      stream?.removeEventListener('addtrack', onStreamTrackChange);
      stream?.removeEventListener('removetrack', onStreamTrackChange);
    };
  }, [stream, trackKey, camOn, screenSharing, isLocal]);

  const hasVideoTrack = Boolean(
    stream && stream.getVideoTracks().some((t) => t.readyState === 'live')
  );
  const showImagePreview = Boolean(previewImageUrl && screenSharing);
  const showVideo = !showImagePreview && hasVideoTrack && (camOn || screenSharing);

  const sizeClass = screenSharing
    ? isPinned
      ? 'w-full h-full flex-1 aspect-video max-h-[calc(100dvh-11.5rem)] lg:max-h-[calc(100dvh-9.5rem)] min-h-56'
      : 'w-full col-span-full aspect-video max-h-[68dvh] min-h-56'
    : isPinned
    ? 'w-full max-w-3xl mx-auto aspect-video max-h-[58dvh] min-h-48'
    : 'w-full aspect-video max-h-60 sm:max-h-72 min-h-40 sm:min-h-48';

  return (
    <div
      ref={containerRef}
      className={`relative rounded-2xl sm:rounded-3xl overflow-hidden bg-slate-950 border transition flex items-center justify-center ${sizeClass} ${
        handRaised
          ? 'border-amber-400 ring-2 ring-amber-400/50'
          : isPinned
          ? 'border-emerald-400 ring-2 ring-emerald-400/40'
          : screenSharing
          ? 'border-blue-500/70 ring-1 ring-blue-400/40'
          : 'border-slate-700/80'
      }`}
    >
      {/* Crisp direct slide preview for local presenter */}
      {showImagePreview && previewImageUrl && (
        <img
          src={previewImageUrl}
          alt="Slide presentasi"
          className={`w-full h-full ${
            fitMode === 'cover' ? 'object-cover' : 'object-contain'
          } bg-slate-950`}
        />
      )}

      {/* Keep video element mounted so remote audio plays even when cam is off */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal}
        className={`w-full h-full ${
          screenSharing
            ? fitMode === 'cover'
              ? 'object-cover bg-slate-950'
              : 'object-contain bg-slate-950'
            : 'object-cover'
        } ${isLocal && !screenSharing ? 'scale-x-[-1]' : ''} ${
          showVideo ? 'opacity-100' : 'opacity-0 absolute inset-0 pointer-events-none'
        }`}
      />

      {/* Loading indicator while waiting for first screen-share video frame */}
      {showVideo && screenSharing && !hasFrame && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/90 text-slate-200 pointer-events-none px-4 text-center">
          <div className="w-8 h-8 border-3 border-blue-400/30 border-t-blue-400 rounded-full animate-spin" />
          <p className="text-xs font-bold">Menyiapkan tampilan layar...</p>
          <p className="text-[11px] text-slate-400 max-w-xs">
            Jika tetap hitam setelah beberapa detik, coba tekan tombol <strong>Hubungkan Ulang</strong> atau pilih ulang jendela/tab.
          </p>
        </div>
      )}

      {!showVideo && !showImagePreview && (
        <div className="flex flex-col items-center justify-center gap-2.5 p-6 text-center">
          {photoURL && !imgErr ? (
            <img
              src={photoURL}
              alt={name}
              onError={() => setImgErr(true)}
              className="w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover ring-4 ring-emerald-500/30 shadow-lg"
            />
          ) : (
            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-gradient-to-br from-emerald-600 to-teal-700 text-white font-black text-2xl flex items-center justify-center ring-4 ring-emerald-400/30 shadow-lg">
              {getInitials(name)}
            </div>
          )}
          <div>
            <p className="font-bold text-sm text-white">{name}</p>
            {subtitle && <p className="text-[11px] text-slate-400">{subtitle}</p>}
          </div>
        </div>
      )}

      {/* Top left audio-unblock button if browser autoplay muted remote audio */}
      {!isLocal && audioBlocked && (
        <button
          type="button"
          onClick={() => {
            const el = videoRef.current;
            if (!el) return;
            el.muted = false;
            setAudioBlocked(false);
            void el.play().catch(() => {});
          }}
          className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-[11px] font-extrabold shadow-lg cursor-pointer"
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>Aktifkan Suara</span>
        </button>
      )}

      {/* Top right controls */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10">
        {handRaised && (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-amber-400 text-amber-950 text-[10px] font-black shadow-md animate-bounce">
            <Hand className="w-3 h-3" />
            Angkat Tangan
          </span>
        )}
        {screenSharing && (
          <span className="px-2 py-1 rounded-xl bg-blue-600/90 text-white text-[10px] font-bold">
            Berbagi Layar
          </span>
        )}
        {screenSharing && (showVideo || showImagePreview) && (
          <button
            type="button"
            onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
            className="p-1.5 rounded-xl bg-black/55 hover:bg-black/80 text-white transition cursor-pointer backdrop-blur-xs"
            title={fitMode === 'contain' ? 'Perbesar / Isi layar' : 'Sesuaikan penuh'}
          >
            {fitMode === 'contain' ? <Expand className="w-3.5 h-3.5" /> : <Shrink className="w-3.5 h-3.5" />}
          </button>
        )}
        {(showVideo || showImagePreview) && (
          <button
            type="button"
            onClick={() => {
              const target = containerRef.current;
              const videoEl = videoRef.current;
              if (target?.requestFullscreen) {
                if (document.fullscreenElement) {
                  void document.exitFullscreen().catch(() => {});
                } else {
                  void target.requestFullscreen().catch(() => {});
                }
              } else if (
                videoEl &&
                (videoEl as unknown as { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen
              ) {
                (videoEl as unknown as { webkitEnterFullscreen: () => void }).webkitEnterFullscreen();
              }
            }}
            className="p-1.5 rounded-xl bg-black/55 hover:bg-black/80 text-white transition cursor-pointer backdrop-blur-xs"
            title="Layar penuh"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
        {onTogglePin && (
          <button
            type="button"
            onClick={onTogglePin}
            className="p-1.5 rounded-xl bg-black/55 hover:bg-black/80 text-white transition cursor-pointer backdrop-blur-xs"
            title={isPinned ? 'Lepas sematan' : 'Sematkan layar'}
          >
            {isPinned ? <PinOff className="w-3.5 h-3.5 text-emerald-300" /> : <Pin className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Bottom left name badge */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-black/60 backdrop-blur-xs text-white text-[11px] font-semibold max-w-full truncate">
          {micOn ? (
            <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          )}
          <span className="truncate">
            {name}
            {isLocal ? ' (Anda)' : ''}
          </span>
          {isHost && (
            <span className="text-[9px] uppercase font-black px-1.5 py-0.5 rounded-md bg-emerald-600/90 text-white shrink-0">
              Host
            </span>
          )}
        </div>

        {!isLocal && connectionState && connectionState !== 'connected' && (
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded-lg shrink-0 ${
              connectionState === 'failed'
                ? 'bg-rose-600/90 text-white'
                : 'bg-amber-500/80 text-amber-950'
            }`}
          >
            {connectionState === 'failed' ? 'Terputus' : 'Menyambung...'}
          </span>
        )}
      </div>
    </div>
  );
};

export const MeetRoomCallPage: React.FC = () => {
  const { roomId: paramId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const { currentUser, isAdmin } = useAppStore();

  const [room, setRoom] = useState<MeetRoom | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(true);
  const [resolvedRoomId, setResolvedRoomId] = useState<string>('');

  // Pre-join states
  const [joined, setJoined] = useState(false);
  const [preMicOn, setPreMicOn] = useState(true);
  const [preCamOn, setPreCamOn] = useState(true);
  const [preAudioOnly, setPreAudioOnly] = useState(false);
  const [preStream, setPreStream] = useState<MediaStream | null>(null);
  const [preMediaNote, setPreMediaNote] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const preVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);

  // Active call UI states
  const [sidePanel, setSidePanel] = useState<'none' | 'chat' | 'people'>('none');
  const [chatText, setChatText] = useState('');
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [lastReadMsgCount, setLastReadMsgCount] = useState(0);
  const [showShareModal, setShowShareModal] = useState(false);
  const [slideUrls, setSlideUrls] = useState<string[]>([]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [localVideoFileUrl, setLocalVideoFileUrl] = useState<string | null>(null);
  const presenterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const presenterVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Resolve room by ID or code
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    const load = async () => {
      if (!paramId) {
        setLoadingRoom(false);
        return;
      }
      setLoadingRoom(true);
      const found = await findMeetRoomByCodeOrId(paramId);
      if (!active) return;

      if (found) {
        setResolvedRoomId(found.id);
        setRoom(found);
        unsub = subscribeMeetRoomById(found.id, (updated) => {
          if (active) setRoom(updated);
        });
      } else {
        setRoom(null);
      }
      setLoadingRoom(false);
    };

    void load();
    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, [paramId]);

  // Pre-join camera/mic preview
  const roomIdForPreview = room?.id;
  const roomStatusForPreview = room?.status;
  const isKajianBesarPreview = room?.roomMode === 'kajian_besar';
  const isHostPreview = Boolean(room && currentUser && room.hostId === currentUser.uid);

  useEffect(() => {
    if (joined || !roomIdForPreview || roomStatusForPreview === 'ended') return;
    let cancelled = false;

    const initPreview = async () => {
      // In Kajian Besar mode, non-host members join cleanly as listeners (saves bandwidth & CPU for 40+ members)
      if (isKajianBesarPreview && !isHostPreview) {
        setPreMicOn(false);
        setPreCamOn(false);
        setPreMediaNote(
          'Mode Kajian Besar aktif — Anda akan masuk sebagai pendengar ringan. Anda bisa menyalakan mic / angkat tangan kapan saja.'
        );
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setPreMediaNote('Browser tidak mendukung kamera/mikrofon. Anda tetap bisa bergabung dalam mode dengar & chat.');
        setPreMicOn(false);
        setPreCamOn(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: CLEAN_AUDIO_CONSTRAINTS,
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        setPreStream(stream);
        setPreMediaNote(null);
      } catch {
        // Fallback: audio only
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: CLEAN_AUDIO_CONSTRAINTS
          });
          if (cancelled) {
            audioOnly.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = audioOnly;
          setPreStream(audioOnly);
          setPreCamOn(false);
          setPreMediaNote('Kamera tidak tersedia — siap bergabung dalam mode suara (audio).');
        } catch {
          setPreMicOn(false);
          setPreCamOn(false);
          setPreMediaNote('Izin kamera & mikrofon ditolak. Anda tetap bisa masuk dalam mode dengar & chat, lalu aktifkan kapan saja.');
        }
      }
    };

    void initPreview();
    return () => {
      cancelled = true;
    };
  }, [joined, roomIdForPreview, roomStatusForPreview, isKajianBesarPreview, isHostPreview]);

  // Attach preview stream to video tag
  useEffect(() => {
    if (preVideoRef.current && preStream) {
      preVideoRef.current.srcObject = preStream;
    }
  }, [preStream, preCamOn]);

  // Toggle preview tracks cleanly
  useEffect(() => {
    if (joined || !localStreamRef.current) return;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = preMicOn;
    });
    localStreamRef.current.getVideoTracks().forEach((t) => {
      t.enabled = preAudioOnly ? false : preCamOn;
    });
  }, [preMicOn, preCamOn, preAudioOnly, joined]);

  // Stop media tracks when leaving page completely
  useEffect(() => {
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
    };
  }, []);

  const webrtc = useWebRTCRoom({
    roomId: resolvedRoomId,
    user: currentUser,
    joined,
    initialMicOn: preMicOn,
    initialCamOn: preAudioOnly ? false : preCamOn,
    initialAudioOnly: preAudioOnly,
    roomMode: room?.roomMode || 'interaktif',
    hostId: room?.hostId,
    localStreamRef
  });

  // Stopwatch timer inside active call (shows unlimited duration!)
  useEffect(() => {
    if (!joined) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => {
      window.clearInterval(timer);
      setElapsedSec(0);
    };
  }, [joined]);

  // Scroll chat to bottom when new message arrives
  useEffect(() => {
    if (sidePanel === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [webrtc.messages.length, sidePanel]);

  const unreadCount = sidePanel === 'chat' ? 0 : Math.max(0, webrtc.messages.length - lastReadMsgCount);

  // Auto-spotlight whoever starts sharing screen so PPT/Word/PDF/Video fills the stage cleanly
  const activeScreenSharerPeer = webrtc.remotePeers.find((p) => p.participant.screenSharing);
  const autoLocalSpotlight =
    webrtc.screenSharing && (slideUrls.length > 0 || Boolean(localVideoFileUrl));
  const effectivePinnedId =
    pinnedId ??
    activeScreenSharerPeer?.peerId ??
    (autoLocalSpotlight ? '__local__' : null);

  const slideImgRef = useRef<HTMLImageElement | null>(null);

  // Clean up local object URLs when leaving or stopping share
  const cleanupLocalPresenterMedia = () => {
    slideImgRef.current = null;
    slideUrls.forEach((url) => URL.revokeObjectURL(url));
    setSlideUrls([]);
    setSlideIndex(0);
    if (localVideoFileUrl) {
      URL.revokeObjectURL(localVideoFileUrl);
      setLocalVideoFileUrl(null);
    }
    if (presenterVideoRef.current) {
      presenterVideoRef.current.pause();
      presenterVideoRef.current.removeAttribute('src');
      presenterVideoRef.current.load();
    }
  };

  // Paint an image object cleanly onto the 1280x720 presenter canvas (aspect-fit)
  const paintSlideImage = (img: HTMLImageElement) => {
    const canvas = presenterCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    const x = (canvas.width - w) / 2;
    const y = (canvas.height - h) / 2;
    ctx.drawImage(img, x, y, w, h);
  };

  // Load slide image onto presenter canvas and resolve once first frame is painted
  const drawSlideToCanvas = (url: string): Promise<void> =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        slideImgRef.current = img;
        paintSlideImage(img);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = url;
    });

  // Repaint active slide periodically so late-joining peers & WebRTC encoders never show black
  useEffect(() => {
    if (slideUrls.length === 0 || !slideUrls[slideIndex]) return;
    void drawSlideToCanvas(slideUrls[slideIndex]);
    const repaintTimer = window.setInterval(() => {
      if (slideImgRef.current) {
        paintSlideImage(slideImgRef.current);
      }
    }, 500);
    return () => window.clearInterval(repaintTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideUrls, slideIndex]);

  const handleStopAnyShare = async () => {
    cleanupLocalPresenterMedia();
    if (pinnedId === '__local__') setPinnedId(null);
    await webrtc.stopScreenShare();
  };

  const handleShareImageFiles = async (files: File[]) => {
    const canvas = presenterCanvasRef.current;
    if (!canvas) return;
    cleanupLocalPresenterMedia();
    const urls = files.map((f) => URL.createObjectURL(f));
    setSlideUrls(urls);
    setSlideIndex(0);

    // Wait until the first slide image is fully painted BEFORE starting captureStream
    await drawSlideToCanvas(urls[0]);

    const captureFn =
      (canvas as unknown as { captureStream?: (fps?: number) => MediaStream }).captureStream ||
      (canvas as unknown as { mozCaptureStream?: (fps?: number) => MediaStream }).mozCaptureStream;
    if (!captureFn) {
      alert('Browser ini belum mendukung streaming slide gambar. Gunakan Share Layar di Chrome Laptop.');
      cleanupLocalPresenterMedia();
      return;
    }
    const stream = captureFn.call(canvas, 10);
    setPinnedId('__local__');
    await webrtc.startCustomShareStream(stream);
  };

  const handleShareVideoFile = async (file: File) => {
    const videoEl = presenterVideoRef.current;
    if (!videoEl) return;
    cleanupLocalPresenterMedia();
    const url = URL.createObjectURL(file);
    setLocalVideoFileUrl(url);
    videoEl.src = url;
    videoEl.muted = false;
    videoEl.loop = false;

    try {
      await videoEl.play();
    } catch {
      alert('Klik putar sekali lagi jika browser memblokir pemutaran otomatis.');
      return;
    }

    // Wait briefly for first decoded video frame so captureStream doesn't start black
    if (videoEl.readyState < 2) {
      await new Promise<void>((resolve) => {
        const done = () => {
          videoEl.removeEventListener('loadeddata', done);
          resolve();
        };
        videoEl.addEventListener('loadeddata', done);
        window.setTimeout(done, 1200);
      });
    }

    const captureFn =
      (videoEl as unknown as { captureStream?: () => MediaStream }).captureStream ||
      (videoEl as unknown as { mozCaptureStream?: () => MediaStream }).mozCaptureStream;
    if (!captureFn) {
      alert('Browser ini tidak mendukung streaming file video langsung. Putar video lalu gunakan opsi Share Layar + Audio Tab.');
      cleanupLocalPresenterMedia();
      return;
    }

    const stream = captureFn.call(videoEl);
    setPinnedId('__local__');
    await webrtc.startCustomShareStream(stream);
  };

  const handleSendDocumentLink = async (title: string, url: string) => {
    await webrtc.sendMessage(`📄 ${title}\n${url}`);
    setSidePanel('chat');
    setLastReadMsgCount(webrtc.messages.length + 1);
  };

  const handleJoinRoom = async () => {
    if (!room) return;
    if (room.pin && room.hostId !== currentUser?.uid && !isAdmin) {
      if (pinInput.trim() !== room.pin) {
        setPinError('PIN ruang salah. Silakan tanyakan PIN kepada host/pembimbing.');
        return;
      }
    }
    setPinError(null);
    if (room.status === 'scheduled' && (isAdmin || room.hostId === currentUser?.uid)) {
      await updateMeetRoomStatus(room.id, 'live');
    }
    setJoined(true);
  };

  const handleLeaveCall = () => {
    cleanupLocalPresenterMedia();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setJoined(false);
    navigate('/ruang-meet');
  };

  const handleEndSession = async () => {
    if (!room) return;
    if (confirm(`Akhiri sesi "${room.title}" untuk semua peserta?`)) {
      await updateMeetRoomStatus(room.id, 'ended');
      handleLeaveCall();
    }
  };

  const handleCopyInvite = async () => {
    if (!room) return;
    const url = `${window.location.origin}/ruang-meet/${room.id}`;
    const text = `Yuk gabung Ruang Meet IQ UNINUS!\nJudul: ${room.title}\nKode: ${room.code}${room.pin ? `\nPIN: ${room.pin}` : ''}\nLink: ${url}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      prompt('Salin link ruang meet:', url);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;
    const t = chatText;
    setChatText('');
    await webrtc.sendMessage(t);
  };

  if (loadingRoom) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-3">
        <div className="w-10 h-10 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mx-auto" />
        <p className="text-xs font-bold text-slate-600">Memuat Ruang Meet IQ...</p>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-3xl bg-rose-50 text-rose-500 flex items-center justify-center mx-auto">
          <VideoOff className="w-8 h-8" />
        </div>
        <h2 className="text-lg font-extrabold text-slate-900">Ruang Meet Tidak Ditemukan</h2>
        <p className="text-xs text-slate-500">
          Ruang ini mungkin sudah dihapus atau kode undangan yang dimasukkan kurang tepat.
        </p>
        <Link
          to="/ruang-meet"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-bold shadow-xs"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Daftar Ruang Meet</span>
        </Link>
      </div>
    );
  }

  const canManage = isAdmin || currentUser?.uid === room.hostId;
  const totalParticipants = 1 + webrtc.remotePeers.length;
  const hasFailedPeer = webrtc.remotePeers.some((p) => p.connectionState === 'failed');

  // === VIEW 1: PRE-JOIN LOBBY ===
  if (!joined) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <Link
          to="/ruang-meet"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:text-emerald-900"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Ruang Meet IQ</span>
        </Link>

        <div className="bg-white rounded-3xl border border-emerald-100 shadow-lg overflow-hidden grid grid-cols-1 md:grid-cols-5">
          {/* Camera Preview */}
          <div className="md:col-span-3 bg-slate-950 p-4 sm:p-5 flex flex-col justify-between gap-4 min-h-72">
            <div className="flex items-center justify-between text-xs text-white">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-600/80 font-bold text-[11px]">
                <InfinityIcon className="w-3.5 h-3.5 text-amber-300" />
                Tanpa Batas Waktu
              </span>
              <span className="font-mono text-slate-300 font-bold">{room.code}</span>
            </div>

            <div className="relative rounded-2xl overflow-hidden bg-slate-900 flex items-center justify-center h-52 sm:h-60">
              {preStream && preCamOn && preStream.getVideoTracks().length > 0 ? (
                <video
                  ref={preVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover scale-x-[-1]"
                />
              ) : (
                <div className="text-center space-y-2 p-4">
                  <div className="w-20 h-20 rounded-full bg-gradient-to-br from-emerald-600 to-teal-700 text-white font-black text-2xl flex items-center justify-center mx-auto ring-4 ring-emerald-500/30">
                    {getInitials(currentUser?.fullName || 'IQ')}
                  </div>
                  <p className="text-xs text-slate-300 font-semibold">
                    {preCamOn ? 'Menyiapkan kamera...' : 'Kamera mati (mode audio)'}
                  </p>
                </div>
              )}
            </div>

            {/* Preview Controls */}
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setPreMicOn((v) => !v)}
                className={`p-3 rounded-2xl transition cursor-pointer ${
                  preMicOn
                    ? 'bg-slate-800 hover:bg-slate-700 text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
                title={preMicOn ? 'Matikan mikrofon' : 'Nyalakan mikrofon'}
              >
                {preMicOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
              </button>
              <button
                type="button"
                onClick={() => setPreCamOn((v) => !v)}
                className={`p-3 rounded-2xl transition cursor-pointer ${
                  preCamOn
                    ? 'bg-slate-800 hover:bg-slate-700 text-white'
                    : 'bg-rose-600 hover:bg-rose-700 text-white'
                }`}
                title={preCamOn ? 'Matikan kamera' : 'Nyalakan kamera'}
              >
                {preCamOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
              </button>
            </div>

            {preMediaNote && (
              <p className="text-[11px] text-amber-300 text-center">{preMediaNote}</p>
            )}
          </div>

          {/* Room Details & Join Form */}
          <div className="md:col-span-2 p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  {room.category}
                </span>
                {room.status === 'live' ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" />
                    LIVE
                  </span>
                ) : room.status === 'scheduled' ? (
                  <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800">
                    Terjadwal
                  </span>
                ) : (
                  <span className="text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                    Selesai
                  </span>
                )}
              </div>

              <h1 className="text-xl font-extrabold text-slate-900 leading-snug">
                {room.title}
              </h1>
              {room.description && (
                <p className="text-xs text-slate-500 leading-relaxed">{room.description}</p>
              )}

              <div className="text-xs text-slate-600 space-y-1 pt-2 border-t border-slate-100">
                <p>
                  Host: <strong className="text-slate-900">{room.hostName}</strong>
                </p>
                <p>
                  Kapasitas:{' '}
                  <strong className="text-emerald-800">
                    Hingga {room.maxParticipants || 50} Peserta
                  </strong>{' '}
                  •{' '}
                  <span>
                    {room.roomMode === 'kajian_besar' ? 'Mode Kajian Besar' : 'Mode Interaktif'}
                  </span>
                </p>
                {room.scheduledAt && room.status === 'scheduled' && (
                  <p>Jadwal: {formatDateTime(room.scheduledAt)}</p>
                )}
              </div>

              {room.pin && !canManage && room.status !== 'ended' && (
                <div className="pt-2 space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-amber-600" />
                    <span>Masukkan PIN Ruang</span>
                  </label>
                  <input
                    type="password"
                    value={pinInput}
                    onChange={(e) => {
                      setPinInput(e.target.value);
                      setPinError(null);
                    }}
                    placeholder="PIN dari host/pembimbing"
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                  {pinError && <p className="text-[11px] font-semibold text-rose-600">{pinError}</p>}
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              {room.status === 'ended' ? (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-600 bg-slate-100 p-3 rounded-2xl text-center">
                    Sesi meet ini telah berakhir.
                  </p>
                  {canManage && (
                    <button
                      type="button"
                      onClick={async () => {
                        await updateMeetRoomStatus(room.id, 'live');
                        setJoined(true);
                      }}
                      className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-2xl text-xs shadow-md cursor-pointer"
                    >
                      Buka Kembali &amp; Masuk
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleJoinRoom}
                  className="w-full py-3 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-extrabold rounded-2xl text-xs shadow-lg transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <Video className="w-4 h-4" />
                  <span>
                    {room.status === 'scheduled' && canManage
                      ? 'Mulai & Masuk Ruang Meet'
                      : 'Masuk Ruang Meet Sekarang'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const next = !preAudioOnly;
                  setPreAudioOnly(next);
                  if (next) setPreCamOn(false);
                }}
                className={`w-full py-2 px-3 rounded-2xl border text-[11px] font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  preAudioOnly
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                <Headphones className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  {preAudioOnly
                    ? 'Mode Hemat Jaringan Aktif (Suara Saja)'
                    : 'Sinyal Lemah? Gabung Mode Suara Saja'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopyInvite}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-2xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedInvite ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                <span>{copiedInvite ? 'Undangan Disalin!' : 'Salin Link & Kode Undangan'}</span>
              </button>

              {room.externalUrl && (
                <a
                  href={room.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2 text-[11px] font-bold text-blue-700 hover:underline flex items-center justify-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka Link Cadangan (GMeet/Zoom)</span>
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === VIEW 2: FULLSCREEN ACTIVE CALL STUDIO ===
  const getGridClass = (count: number) => {
    if (count <= 1) return 'grid-cols-1 max-w-md sm:max-w-lg mx-auto w-full';
    if (count === 2) return 'grid-cols-1 sm:grid-cols-2 max-w-4xl mx-auto w-full';
    if (count <= 4) return 'grid-cols-1 sm:grid-cols-2 max-w-4xl mx-auto w-full';
    return 'grid-cols-2 lg:grid-cols-3 max-w-6xl mx-auto w-full';
  };

  const localTileId = '__local__';
  const isKajianBesar = room.roomMode === 'kajian_besar';
  const pinnedRemote: RemotePeerState | undefined =
    effectivePinnedId && effectivePinnedId !== localTileId
      ? webrtc.remotePeers.find((p) => p.peerId === effectivePinnedId)
      : undefined;

  // In Kajian Besar or when >9 participants join, keep the main stage focused on Host + active speakers
  // while rendering passive listeners in a compact strip so phones stay fast even with 40–100+ members.
  const useCompactListenerStrip = isKajianBesar || totalParticipants > 9;
  const stagePeers = useCompactListenerStrip
    ? webrtc.remotePeers.filter(
        (p) =>
          p.participant.uid === room.hostId ||
          p.participant.micOn ||
          p.participant.camOn ||
          p.participant.screenSharing ||
          p.participant.handRaised
      )
    : webrtc.remotePeers;
  const listenerPeers = useCompactListenerStrip
    ? webrtc.remotePeers.filter((p) => !stagePeers.some((sp) => sp.peerId === p.peerId))
    : [];
  const showLocalOnStage =
    !useCompactListenerStrip ||
    room.hostId === currentUser?.uid ||
    webrtc.micOn ||
    webrtc.camOn ||
    webrtc.screenSharing ||
    webrtc.handRaised ||
    stagePeers.length === 0;
  const stageCount = (showLocalOnStage ? 1 : 0) + stagePeers.length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col">
      {/* Top Studio Bar */}
      <header className="px-3 sm:px-5 py-3 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
            <Video className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <h1 className="font-extrabold text-xs sm:text-sm truncate">{room.title}</h1>
            <div className="flex items-center gap-2 text-[10px] text-slate-400">
              <span className="inline-flex items-center gap-1 font-bold text-rose-400">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                LIVE
              </span>
              <span className="font-mono font-bold text-emerald-300">
                {formatDuration(elapsedSec)}
              </span>
              <span className="hidden sm:inline text-slate-500">• Tanpa Batas Waktu</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyInvite}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold transition cursor-pointer"
            title="Salin link & kode ruang"
          >
            {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="font-mono hidden sm:inline">{room.code}</span>
          </button>

          {room.externalUrl && (
            <a
              href={room.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/40 border border-blue-500/40 text-blue-300 text-xs font-bold inline-flex items-center gap-1"
              title="Link cadangan GMeet/Zoom"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Link Cadangan</span>
            </a>
          )}
        </div>
      </header>

      {/* Smart Audio-Only / Connection Status Banner */}
      {webrtc.audioOnlyMode && (
        <div className="px-4 py-2 bg-emerald-600/20 border-b border-emerald-500/30 flex items-center justify-between gap-2 text-xs text-emerald-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Headphones className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate font-semibold">
              Mode Hemat Jaringan aktif (Suara Saja) — tetap lancar mendengarkan di sinyal lemah
            </span>
          </div>
          <button
            type="button"
            onClick={() => void webrtc.toggleAudioOnlyMode()}
            className="px-2.5 py-1 rounded-lg bg-emerald-500/30 hover:bg-emerald-500/50 text-white font-bold text-[11px] shrink-0 cursor-pointer"
          >
            Aktifkan Video
          </button>
        </div>
      )}

      {(webrtc.mediaError || (webrtc.networkUnstable && !webrtc.audioOnlyMode)) && (
        <div className="px-4 py-2 bg-amber-500/20 border-b border-amber-500/30 flex items-center justify-between gap-2 text-xs text-amber-200 shrink-0">
          <span className="truncate">
            {webrtc.mediaError ||
              (hasFailedPeer
                ? 'Koneksi sedang dipulihkan otomatis. Jika sinyal kurang bagus, aktifkan Mode Suara Saja.'
                : 'Sinyal kurang stabil terdeteksi. Aktifkan Mode Suara Saja agar tetap lancar mendengarkan.')}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {webrtc.networkUnstable && !webrtc.audioOnlyMode && (
              <button
                type="button"
                onClick={() => void webrtc.toggleAudioOnlyMode()}
                className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Headphones className="w-3 h-3" />
                Mode Suara Saja
              </button>
            )}
            {hasFailedPeer && (
              <button
                type="button"
                onClick={webrtc.reconnectAll}
                className="px-2.5 py-1 rounded-lg bg-amber-400 text-amber-950 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Segarkan
              </button>
            )}
            {webrtc.mediaError && (
              <button
                type="button"
                onClick={webrtc.clearMediaError}
                className="p-1 hover:bg-white/10 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area (Grid + Optional Side Panel) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 p-3 sm:p-4 overflow-y-auto flex flex-col justify-center">
          {/* Pinned / Spotlight layout */}
          {effectivePinnedId && (effectivePinnedId === localTileId || pinnedRemote) ? (
            <div className="flex flex-col lg:flex-row gap-3 h-full min-h-0">
              <div className="flex-1 min-h-64 flex flex-col">
                {effectivePinnedId === localTileId ? (
                  <VideoTile
                    stream={webrtc.localDisplayStream}
                    name={currentUser?.fullName || 'Anda'}
                    subtitle={currentUser?.programStudi}
                    photoURL={currentUser?.photoURL}
                    micOn={webrtc.micOn}
                    camOn={webrtc.camOn}
                    handRaised={webrtc.handRaised}
                    screenSharing={webrtc.screenSharing}
                    isLocal
                    isHost={room.hostId === currentUser?.uid}
                    isPinned
                    previewImageUrl={slideUrls[slideIndex] || null}
                    onTogglePin={() => setPinnedId(null)}
                  />
                ) : (
                  pinnedRemote && (
                    <VideoTile
                      stream={pinnedRemote.stream}
                      name={pinnedRemote.participant.name}
                      subtitle={pinnedRemote.participant.programStudi}
                      photoURL={pinnedRemote.participant.photoURL}
                      micOn={pinnedRemote.participant.micOn}
                      camOn={!webrtc.audioOnlyMode && pinnedRemote.participant.camOn}
                      handRaised={pinnedRemote.participant.handRaised}
                      screenSharing={!webrtc.audioOnlyMode && pinnedRemote.participant.screenSharing}
                      isHost={room.hostId === pinnedRemote.participant.uid}
                      connectionState={pinnedRemote.connectionState}
                      isPinned
                      onTogglePin={() => setPinnedId(null)}
                    />
                  )
                )}
              </div>

              <div className="flex lg:flex-col gap-2 overflow-x-auto lg:overflow-y-auto lg:w-56 shrink-0">
                {effectivePinnedId !== localTileId && showLocalOnStage && (
                  <div className="min-w-44 lg:min-w-0">
                    <VideoTile
                      stream={webrtc.localDisplayStream}
                      name={currentUser?.fullName || 'Anda'}
                      photoURL={currentUser?.photoURL}
                      micOn={webrtc.micOn}
                      camOn={webrtc.camOn}
                      handRaised={webrtc.handRaised}
                      screenSharing={webrtc.screenSharing}
                      isLocal
                      isHost={room.hostId === currentUser?.uid}
                      previewImageUrl={slideUrls[slideIndex] || null}
                      onTogglePin={() => setPinnedId(localTileId)}
                    />
                  </div>
                )}
                {stagePeers
                  .filter((p) => p.peerId !== effectivePinnedId)
                  .map((peer) => (
                    <div key={peer.peerId} className="min-w-44 lg:min-w-0">
                      <VideoTile
                        stream={peer.stream}
                        name={peer.participant.name}
                        photoURL={peer.participant.photoURL}
                        micOn={peer.participant.micOn}
                        camOn={!webrtc.audioOnlyMode && peer.participant.camOn}
                        handRaised={peer.participant.handRaised}
                        screenSharing={!webrtc.audioOnlyMode && peer.participant.screenSharing}
                        isHost={room.hostId === peer.participant.uid}
                        connectionState={peer.connectionState}
                        onTogglePin={() => setPinnedId(peer.peerId)}
                      />
                    </div>
                  ))}
              </div>
            </div>
          ) : (
            <div className={`grid gap-3 ${getGridClass(stageCount)}`}>
              {showLocalOnStage && (
                <VideoTile
                  stream={webrtc.localDisplayStream}
                  name={currentUser?.fullName || 'Anda'}
                  subtitle={currentUser?.programStudi}
                  photoURL={currentUser?.photoURL}
                  micOn={webrtc.micOn}
                  camOn={webrtc.camOn}
                  handRaised={webrtc.handRaised}
                  screenSharing={webrtc.screenSharing}
                  isLocal
                  isHost={room.hostId === currentUser?.uid}
                  previewImageUrl={slideUrls[slideIndex] || null}
                  onTogglePin={() => setPinnedId(localTileId)}
                />
              )}

              {stagePeers.map((peer) => (
                <VideoTile
                  key={peer.peerId}
                  stream={peer.stream}
                  name={peer.participant.name}
                  subtitle={peer.participant.programStudi}
                  photoURL={peer.participant.photoURL}
                  micOn={peer.participant.micOn}
                  camOn={!webrtc.audioOnlyMode && peer.participant.camOn}
                  handRaised={peer.participant.handRaised}
                  screenSharing={!webrtc.audioOnlyMode && peer.participant.screenSharing}
                  isHost={room.hostId === peer.participant.uid}
                  connectionState={peer.connectionState}
                  onTogglePin={() => setPinnedId(peer.peerId)}
                />
              ))}
            </div>
          )}

          {/* Compact Listener Strip for Kajian Besar (40–100+ participants) */}
          {listenerPeers.length > 0 && (
            <div className="mt-4 bg-slate-900/80 border border-slate-800 rounded-2xl p-3">
              <p className="text-[11px] font-bold text-slate-400 mb-2">
                Pendengar Lainnya ({listenerPeers.length})
              </p>
              <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto">
                {listenerPeers.map((peer) => (
                  <div
                    key={peer.peerId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800 text-slate-200 text-[11px] font-semibold"
                  >
                    <span className="w-5 h-5 rounded-full bg-emerald-700 text-white text-[9px] font-black flex items-center justify-center shrink-0">
                      {getInitials(peer.participant.name)}
                    </span>
                    <span className="max-w-32 truncate">{peer.participant.name}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Offscreen-rendered (NOT display:none) presenter media elements so captureStream never outputs black frames */}
          <canvas
            ref={presenterCanvasRef}
            width={1280}
            height={720}
            aria-hidden="true"
            className="fixed -left-[9999px] top-0 w-[1280px] h-[720px] opacity-[0.001] pointer-events-none"
          />
          <video
            ref={presenterVideoRef}
            playsInline
            controls={false}
            aria-hidden="true"
            className="fixed -left-[9999px] top-0 w-[1280px] h-[720px] opacity-[0.001] pointer-events-none"
            onEnded={() => {
              if (localVideoFileUrl) {
                void handleStopAnyShare();
              }
            }}
          />

          {/* Slide Navigation Bar when presenting local images */}
          {webrtc.screenSharing && slideUrls.length > 0 && (
            <div className="mt-3 mx-auto flex items-center gap-2 bg-slate-900 border border-slate-700 px-3 py-2 rounded-2xl shadow-lg">
              <button
                type="button"
                disabled={slideIndex === 0}
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-bold text-slate-200 px-2">
                Slide {slideIndex + 1} / {slideUrls.length}
              </span>
              <button
                type="button"
                disabled={slideIndex >= slideUrls.length - 1}
                onClick={() => setSlideIndex((i) => Math.min(slideUrls.length - 1, i + 1))}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Local Screen Share quick status bar */}
          {webrtc.screenSharing && (
            <div className="mt-2 mx-auto flex flex-wrap items-center justify-center gap-2">
              {webrtc.screenShareHasAudio && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold">
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Suara video/layar ikut dibagikan</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => void handleStopAnyShare()}
                className="px-3 py-1 rounded-full bg-rose-600/90 hover:bg-rose-700 text-white text-[11px] font-bold transition cursor-pointer"
              >
                Hentikan Bagikan Layar
              </button>
            </div>
          )}

          {totalParticipants === 1 && (
            <div className="mt-4 text-center space-y-1.5">
              <p className="text-xs font-semibold text-slate-300">
                Menunggu peserta lain bergabung...
              </p>
              <p className="text-[11px] text-slate-500">
                Bagikan kode <strong className="text-emerald-400 font-mono">{room.code}</strong> atau klik tombol salin di atas kanan.
              </p>
            </div>
          )}
        </div>

        {/* Slide-over Side Panel (Chat / Participants) */}
        {sidePanel !== 'none' && (
          <aside className="fixed inset-y-0 right-0 w-full max-w-xs sm:static sm:w-80 bg-slate-900 border-l border-slate-800 flex flex-col z-20 shrink-0">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setSidePanel('chat');
                    setLastReadMsgCount(webrtc.messages.length);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    sidePanel === 'chat' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Chat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (sidePanel === 'chat') setLastReadMsgCount(webrtc.messages.length);
                    setSidePanel('people');
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    sidePanel === 'people' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Peserta ({totalParticipants})
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (sidePanel === 'chat') setLastReadMsgCount(webrtc.messages.length);
                  setSidePanel('none');
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {sidePanel === 'chat' ? (
              <>
                <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                  {webrtc.messages.length === 0 ? (
                    <p className="text-center text-xs text-slate-500 mt-10">
                      Belum ada pesan. Kirim salam atau catatan ayat di sini!
                    </p>
                  ) : (
                    webrtc.messages.map((m) => {
                      const isMine = m.senderUid === currentUser?.uid;
                      return (
                        <div
                          key={m.id}
                          className={`rounded-2xl p-2.5 text-xs ${
                            isMine
                              ? 'bg-emerald-700/80 text-white ml-6'
                              : 'bg-slate-800 text-slate-100 mr-6'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] opacity-75 mb-0.5">
                            <span className="font-bold truncate">
                              {isMine ? 'Anda' : m.senderName}
                              {m.senderRole === 'admin' ? ' • Pembimbing' : ''}
                            </span>
                          </div>
                          <p className="leading-relaxed break-words whitespace-pre-wrap">
                            {renderTextWithLinks(m.text)}
                          </p>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>
                <form
                  onSubmit={handleSendChat}
                  className="p-3 border-t border-slate-800 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="Tulis pesan..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    className="p-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shrink-0"
                    title="Kirim pesan"
                  >
                    <SendIcon className="w-4 h-4" />
                  </button>
                </form>
              </>
            ) : (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/80">
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">
                      {currentUser?.fullName} <span className="text-emerald-400">(Anda)</span>
                    </p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {room.hostId === currentUser?.uid ? 'Host' : 'Peserta'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {webrtc.handRaised && <Hand className="w-3.5 h-3.5 text-amber-400" />}
                    {webrtc.micOn ? (
                      <Mic className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5 text-rose-400" />
                    )}
                  </div>
                </div>

                {webrtc.remotePeers.map((peer) => (
                  <div
                    key={peer.peerId}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-800/50"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{peer.participant.name}</p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {room.hostId === peer.participant.uid ? 'Host' : 'Peserta'} •{' '}
                        {peer.connectionState === 'connected' ? 'Terhubung' : 'Menyambung...'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {peer.participant.handRaised && <Hand className="w-3.5 h-3.5 text-amber-400" />}
                      {peer.participant.micOn ? (
                        <Mic className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5 text-rose-400" />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Floating Control Bar */}
      <footer className="px-2 sm:px-4 py-3 bg-slate-900/95 border-t border-slate-800 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">
        <div className="max-w-3xl mx-auto flex items-center justify-center gap-1.5 sm:gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={webrtc.toggleMic}
            className={`p-3 rounded-2xl transition cursor-pointer ${
              webrtc.micOn
                ? 'bg-slate-800 hover:bg-slate-700 text-white'
                : 'bg-rose-600 hover:bg-rose-700 text-white'
            }`}
            title={webrtc.micOn ? 'Matikan mikrofon' : 'Nyalakan mikrofon'}
          >
            {webrtc.micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={webrtc.toggleCam}
            className={`p-3 rounded-2xl transition cursor-pointer ${
              webrtc.camOn
                ? 'bg-slate-800 hover:bg-slate-700 text-white'
                : 'bg-rose-600 hover:bg-rose-700 text-white'
            }`}
            title={webrtc.camOn ? 'Matikan kamera' : 'Nyalakan kamera'}
          >
            {webrtc.camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={webrtc.switchCamera}
            className="p-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white transition cursor-pointer sm:hidden"
            title="Ganti kamera depan/belakang"
          >
            <SwitchCamera className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (webrtc.screenSharing) {
                void handleStopAnyShare();
              } else {
                setShowShareModal(true);
              }
            }}
            className={`inline-flex p-3 rounded-2xl transition cursor-pointer ${
              webrtc.screenSharing
                ? 'bg-blue-600 hover:bg-blue-700 text-white ring-2 ring-blue-400/60'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
            title={webrtc.screenSharing ? 'Hentikan berbagi layar' : 'Bagikan layar / PPT / PDF / Video'}
          >
            <MonitorUp className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => void webrtc.toggleAudioOnlyMode()}
            className={`p-3 rounded-2xl transition cursor-pointer ${
              webrtc.audioOnlyMode
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-400/60'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
            title={
              webrtc.audioOnlyMode
                ? 'Matikan Mode Suara Saja (tampilkan video)'
                : 'Mode Suara Saja (untuk sinyal lemah)'
            }
          >
            <Headphones className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={webrtc.toggleHandRaise}
            className={`p-3 rounded-2xl transition cursor-pointer ${
              webrtc.handRaised
                ? 'bg-amber-400 hover:bg-amber-300 text-amber-950'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
            title="Angkat tangan"
          >
            <Hand className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setSidePanel((p) => {
                const next = p === 'chat' ? 'none' : 'chat';
                if (next === 'chat') setLastReadMsgCount(webrtc.messages.length);
                return next;
              });
            }}
            className={`relative p-3 rounded-2xl transition cursor-pointer ${
              sidePanel === 'chat'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
            title="Chat ruang"
          >
            <MessageSquare className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSidePanel((p) => (p === 'people' ? 'none' : 'people'))}
            className={`relative p-3 rounded-2xl transition cursor-pointer ${
              sidePanel === 'people'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
            title="Daftar peserta"
          >
            <Users className="w-5 h-5" />
            <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-emerald-500 text-white text-[9px] font-black flex items-center justify-center">
              {totalParticipants}
            </span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={handleEndSession}
              className="px-3.5 py-3 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
              title="Akhiri sesi untuk semua"
            >
              <Square className="w-4 h-4" />
              <span className="hidden sm:inline">Akhiri</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleLeaveCall}
            className="px-4 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer shadow-md"
            title="Keluar dari panggilan"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Keluar</span>
          </button>
        </div>
      </footer>
      {/* Presenter Modal (Share Screen + Audio / Video / Slides / Document Link) */}
      {showShareModal && (
        <SharePresenterModal
          onClose={() => setShowShareModal(false)}
          onShareScreen={webrtc.toggleScreenShare}
          onShareVideoFile={handleShareVideoFile}
          onShareImageFiles={handleShareImageFiles}
          onSendDocumentLink={handleSendDocumentLink}
          isScreenShareSupported={Boolean(navigator.mediaDevices?.getDisplayMedia)}
        />
      )}
    </div>
  );
};
