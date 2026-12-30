import { useEffect, useRef, useState, useCallback } from 'react';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  addDoc
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { MeetChatMessage, MeetParticipant, MeetRoomMode, UserProfile } from '@/types';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ],
  iceCandidatePoolSize: 10,
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require'
};

export const CLEAN_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
  sampleRate: 48000
};

/**
 * Applies a gentle high-pass (95 Hz) + low-pass (11 kHz) + compressor chain
 * to strip 50/60 Hz mains hum, fan rumble, and hiss without hurting speech clarity.
 */
function createCleanMicChain(
  ctx: AudioContext,
  rawMicTrack: MediaStreamTrack,
  destination: AudioNode
): GainNode {
  const source = ctx.createMediaStreamSource(new MediaStream([rawMicTrack]));
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 95;
  highpass.Q.value = 0.707;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 11000;
  lowpass.Q.value = 0.707;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -24;
  compressor.knee.value = 18;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.15;

  const gain = ctx.createGain();
  gain.gain.value = 1;

  source
    .connect(highpass)
    .connect(lowpass)
    .connect(compressor)
    .connect(gain)
    .connect(destination);

  return gain;
}

const HEARTBEAT_MS = 15_000;
const STALE_PEER_MS = 90_000;

export interface RemotePeerState {
  peerId: string;
  participant: MeetParticipant;
  stream: MediaStream | null;
  connectionState: RTCPeerConnectionState | 'new';
}

interface SignalDoc {
  from: string;
  to: string;
  type: 'offer' | 'answer' | 'ice';
  payload: RTCSessionDescriptionInit | RTCIceCandidateInit;
  createdAt: number;
}

interface UseWebRTCRoomOptions {
  roomId: string;
  user: UserProfile | null;
  joined: boolean;
  initialMicOn: boolean;
  initialCamOn: boolean;
  initialAudioOnly?: boolean;
  roomMode?: MeetRoomMode;
  hostId?: string;
  localStreamRef: React.MutableRefObject<MediaStream | null>;
}

export const useWebRTCRoom = ({
  roomId,
  user,
  joined,
  initialMicOn,
  initialCamOn,
  initialAudioOnly = false,
  roomMode = 'interaktif',
  hostId,
  localStreamRef
}: UseWebRTCRoomOptions) => {
  const peerIdRef = useRef<string>('');
  if (!peerIdRef.current && user) {
    peerIdRef.current = `${user.uid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  const [micOn, setMicOn] = useState(initialMicOn);
  const [camOn, setCamOn] = useState(initialAudioOnly ? false : initialCamOn);
  const [audioOnlyMode, setAudioOnlyMode] = useState(initialAudioOnly);
  const [networkUnstable, setNetworkUnstable] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenShareHasAudio, setScreenShareHasAudio] = useState(false);
  const [localDisplayStream, setLocalDisplayStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerState[]>([]);
  const [messages, setMessages] = useState<MeetChatMessage[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const processedSignalsRef = useRef<Set<string>>(new Set());
  const participantsMapRef = useRef<Map<string, MeetParticipant>>(new Map());
  const makingOfferRef = useRef<Set<string>>(new Set());
  const reconnectTimersRef = useRef<Map<string, number>>(new Map());
  const reconnectAttemptsRef = useRef<Map<string, number>>(new Map());
  const initiateOfferRef = useRef<(pid: string, forceRestart?: boolean) => Promise<void>>(
    async () => {}
  );
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const screenAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const camTrackBeforeShareRef = useRef<MediaStreamTrack | null>(null);
  const micTrackBeforeShareRef = useRef<MediaStreamTrack | null>(null);
  const audioMixerCtxRef = useRef<AudioContext | null>(null);
  const micGainRef = useRef<GainNode | null>(null);
  const isScreenSharingRef = useRef(false);
  const micOnRef = useRef(initialMicOn);
  const camOnRef = useRef(initialAudioOnly ? false : initialCamOn);
  const audioOnlyModeRef = useRef(initialAudioOnly);

  const syncRemotePeersUI = useCallback(() => {
    const localId = peerIdRef.current;
    const cutoff = Date.now() - STALE_PEER_MS;
    const list: RemotePeerState[] = [];

    participantsMapRef.current.forEach((participant, pid) => {
      if (pid === localId) return;
      if ((participant.lastSeen || 0) < cutoff) return;
      const pc = pcsRef.current.get(pid);
      list.push({
        peerId: pid,
        participant,
        stream: remoteStreamsRef.current.get(pid) || null,
        connectionState: pc ? pc.connectionState : 'new'
      });
    });

    list.sort((a, b) => a.participant.joinedAt.localeCompare(b.participant.joinedAt));
    setRemotePeers(list);
  }, []);

  const clearReconnectTimer = useCallback((remotePeerId: string) => {
    const timer = reconnectTimersRef.current.get(remotePeerId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      reconnectTimersRef.current.delete(remotePeerId);
    }
  }, []);

  const closePeerConnection = useCallback((remotePeerId: string) => {
    clearReconnectTimer(remotePeerId);
    reconnectAttemptsRef.current.delete(remotePeerId);
    const pc = pcsRef.current.get(remotePeerId);
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pcsRef.current.delete(remotePeerId);
    }
    remoteStreamsRef.current.delete(remotePeerId);
    pendingIceRef.current.delete(remotePeerId);
    makingOfferRef.current.delete(remotePeerId);
  }, [clearReconnectTimer]);

  const sendSignal = useCallback(
    async (
      to: string,
      type: SignalDoc['type'],
      payload: RTCSessionDescriptionInit | RTCIceCandidateInit
    ) => {
      if (!db || !roomId || !peerIdRef.current) return;
      try {
        const signalData: SignalDoc = {
          from: peerIdRef.current,
          to,
          type,
          payload,
          createdAt: Date.now()
        };
        await addDoc(collection(db, 'meetRooms', roomId, 'signals'), signalData);
      } catch (e) {
        console.warn('WebRTC sendSignal error:', e);
      }
    },
    [roomId]
  );

  const attachLocalTracks = useCallback((pc: RTCPeerConnection) => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const existingSenders = pc.getSenders();
    stream.getTracks().forEach((track) => {
      const alreadyAdded = existingSenders.some((s) => s.track && s.track.id === track.id);
      if (!alreadyAdded) {
        pc.addTrack(track, stream);
      }
    });
  }, [localStreamRef]);

  const getOrCreatePeerConnection = useCallback(
    (remotePeerId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(remotePeerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(remotePeerId, pc);

      // Prepare remote stream container
      const remoteStream = new MediaStream();
      remoteStreamsRef.current.set(remotePeerId, remoteStream);

      attachLocalTracks(pc);

      pc.ontrack = (event) => {
        const incomingTrack = event.track;
        const incomingStream = event.streams && event.streams[0];
        const prevStream = remoteStreamsRef.current.get(remotePeerId);
        const tracksToKeep: MediaStreamTrack[] = [];

        if (prevStream) {
          prevStream.getTracks().forEach((existing) => {
            if (existing.readyState !== 'ended' && existing.kind !== incomingTrack.kind) {
              tracksToKeep.push(existing);
            }
          });
        }

        // Collect all live tracks from incomingStream (if present) or fallback to incomingTrack
        const incomingTracks = incomingStream ? incomingStream.getTracks() : [incomingTrack];
        incomingTracks.forEach((t) => {
          if (t.readyState === 'ended') return;
          const idx = tracksToKeep.findIndex((existing) => existing.kind === t.kind);
          if (idx >= 0) {
            tracksToKeep[idx] = t;
          } else {
            tracksToKeep.push(t);
          }
        });

        // Always create a NEW MediaStream reference so React detects the change and updates <video>.srcObject
        const nextStream = new MediaStream(tracksToKeep);
        remoteStreamsRef.current.set(remotePeerId, nextStream);

        // When a previously muted WebRTC track receives real media frames, clone stream ref to force video refresh
        incomingTrack.onunmute = () => {
          const cur = remoteStreamsRef.current.get(remotePeerId);
          if (cur) {
            remoteStreamsRef.current.set(remotePeerId, new MediaStream(cur.getTracks()));
          }
          syncRemotePeersUI();
        };

        syncRemotePeersUI();
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void sendSignal(remotePeerId, 'ice', event.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        syncRemotePeersUI();
        if (pc.connectionState === 'connected') {
          clearReconnectTimer(remotePeerId);
          reconnectAttemptsRef.current.delete(remotePeerId);

          // Adaptive bitrate cap: crisp high bitrate for screen share, lower cap for group cams
          const shouldCap =
            !isScreenSharingRef.current &&
            (roomMode === 'kajian_besar' || participantsMapRef.current.size > 6);
          pc.getSenders().forEach((sender) => {
            if (sender.track?.kind === 'video') {
              try {
                const params = sender.getParameters();
                if (!params.encodings || params.encodings.length === 0) {
                  params.encodings = [{}];
                }
                if (isScreenSharingRef.current) {
                  params.encodings[0].maxBitrate = 1_500_000;
                  params.encodings[0].maxFramerate = 30;
                } else {
                  params.encodings[0].maxBitrate = shouldCap ? 220_000 : 800_000;
                  params.encodings[0].maxFramerate = shouldCap ? 15 : 24;
                }
                void sender.setParameters(params).catch(() => {});
              } catch {
                // ignore unsupported browser parameter errors
              }
            }
          });
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          // Automatic silent self-healing reconnect (no manual click needed)
          if (reconnectTimersRef.current.has(remotePeerId)) return;

          const attempts = reconnectAttemptsRef.current.get(remotePeerId) || 0;
          if (attempts >= 1) {
            setNetworkUnstable(true);
          }

          if (attempts < 5) {
            const isOfferer = peerIdRef.current < remotePeerId;
            const baseDelay =
              pc.connectionState === 'failed'
                ? Math.min(8000, 1500 * Math.pow(2, attempts))
                : isOfferer
                ? 3500
                : 5500;

            const timer = window.setTimeout(() => {
              reconnectTimersRef.current.delete(remotePeerId);
              const curPc = pcsRef.current.get(remotePeerId);
              if (!curPc || curPc.connectionState === 'connected') return;
              reconnectAttemptsRef.current.set(remotePeerId, attempts + 1);
              try {
                curPc.restartIce();
              } catch {
                // ignore
              }
              void initiateOfferRef.current(remotePeerId, true);
            }, baseDelay);

            reconnectTimersRef.current.set(remotePeerId, timer);
          }
        }
      };

      return pc;
    },
    [attachLocalTracks, clearReconnectTimer, sendSignal, syncRemotePeersUI, roomMode]
  );

  const flushPendingIce = useCallback(async (remotePeerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(remotePeerId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(remotePeerId);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (e) {
        console.warn('ICE flush note:', e);
      }
    }
  }, []);

  const initiateOffer = useCallback(
    async (remotePeerId: string, forceRestart = false) => {
      if (makingOfferRef.current.has(remotePeerId)) return;
      makingOfferRef.current.add(remotePeerId);
      try {
        const pc = getOrCreatePeerConnection(remotePeerId);
        // Ensure at least recv transceivers when joining without local media
        const hasAudioSender = pc.getTransceivers().some((t) => t.receiver.track.kind === 'audio');
        const hasVideoSender = pc.getTransceivers().some((t) => t.receiver.track.kind === 'video');
        if (!hasAudioSender) pc.addTransceiver('audio', { direction: 'recvonly' });
        if (!hasVideoSender) {
          pc.addTransceiver('video', {
            direction: audioOnlyModeRef.current ? 'inactive' : 'recvonly'
          });
        } else if (audioOnlyModeRef.current) {
          pc.getTransceivers().forEach((t) => {
            if (t.receiver.track.kind === 'video' || t.sender.track?.kind === 'video') {
              t.direction = 'inactive';
            }
          });
        }

        const offer = await pc.createOffer(forceRestart ? { iceRestart: true } : undefined);
        await pc.setLocalDescription(offer);
        await sendSignal(remotePeerId, 'offer', {
          type: offer.type,
          sdp: offer.sdp
        });
      } catch (e) {
        console.warn('WebRTC createOffer note:', e);
      } finally {
        makingOfferRef.current.delete(remotePeerId);
      }
    },
    [getOrCreatePeerConnection, sendSignal]
  );

  // Keep ref pointing to latest initiateOffer for automatic reconnect timers
  useEffect(() => {
    initiateOfferRef.current = initiateOffer;
  }, [initiateOffer]);

  // Sync initial mic/cam/audioOnly toggles to active tracks
  useEffect(() => {
    if (!joined) return;
    setMicOn(initialMicOn);
    const effectiveCam = initialAudioOnly ? false : initialCamOn;
    setCamOn(effectiveCam);
    setAudioOnlyMode(initialAudioOnly);
    micOnRef.current = initialMicOn;
    camOnRef.current = effectiveCam;
    audioOnlyModeRef.current = initialAudioOnly;
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = initialMicOn;
      });
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = effectiveCam;
      });
      setLocalDisplayStream(localStreamRef.current);
    }
  }, [joined, initialMicOn, initialCamOn, initialAudioOnly, localStreamRef]);

  // Main Firestore room lifecycle (presence, signaling, chat)
  useEffect(() => {
    if (!joined || !user || !roomId || !db) return;

    const localPeerId = peerIdRef.current;
    const participantRef = doc(db, 'meetRooms', roomId, 'participants', localPeerId);
    const localStream = localStreamRef.current;

    const initialParticipant: MeetParticipant = {
      peerId: localPeerId,
      uid: user.uid,
      name: user.fullName,
      role: user.role,
      ...(user.photoURL ? { photoURL: user.photoURL } : {}),
      ...(user.programStudi ? { programStudi: user.programStudi } : {}),
      micOn: Boolean(initialMicOn && localStream && localStream.getAudioTracks().length > 0),
      camOn: Boolean(initialCamOn && localStream && localStream.getVideoTracks().length > 0),
      handRaised: false,
      screenSharing: false,
      joinedAt: new Date().toISOString(),
      lastSeen: Date.now()
    };

    void setDoc(participantRef, initialParticipant);

    // Heartbeat so stale/closed tabs are cleaned out
    const heartbeatTimer = window.setInterval(() => {
      void updateDoc(participantRef, { lastSeen: Date.now() }).catch(() => {});
      syncRemotePeersUI();
    }, HEARTBEAT_MS);

    // Auto-heal connections when internet comes back or user returns to tab
    const handleOnlineOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      void updateDoc(participantRef, { lastSeen: Date.now() }).catch(() => {});
      pcsRef.current.forEach((pc, pid) => {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          try {
            pc.restartIce();
          } catch {
            // ignore
          }
          void initiateOfferRef.current(pid, true);
        }
      });
    };
    window.addEventListener('online', handleOnlineOrVisible);
    document.addEventListener('visibilitychange', handleOnlineOrVisible);

    // Clean exit on tab close
    const handleUnload = () => {
      void deleteDoc(participantRef).catch(() => {});
    };
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);

    // Listen to participants
    const unsubParticipants = onSnapshot(
      collection(db, 'meetRooms', roomId, 'participants'),
      (snap) => {
        const nextMap = new Map<string, MeetParticipant>();
        const cutoff = Date.now() - STALE_PEER_MS;

        snap.forEach((d) => {
          const p = d.data() as MeetParticipant;
          nextMap.set(p.peerId, p);
        });

        // Close connections for peers who left or went stale
        pcsRef.current.forEach((_pc, pid) => {
          const p = nextMap.get(pid);
          if (!p || (p.lastSeen || 0) < cutoff) {
            closePeerConnection(pid);
          }
        });

        participantsMapRef.current = nextMap;

        // Smart topology: in kajian_besar (40–100+ members), listeners only connect to Host or active speakers
        const localIsHost = Boolean(hostId && user.uid === hostId);
        const localParticipant = nextMap.get(localPeerId);
        const localIsSpeaking = Boolean(
          localIsHost ||
            localParticipant?.micOn ||
            localParticipant?.camOn ||
            localParticipant?.screenSharing
        );

        nextMap.forEach((p, pid) => {
          if (pid === localPeerId) return;
          if ((p.lastSeen || 0) < cutoff) return;

          const remoteIsHostOrSpeaking = Boolean(
            (hostId && p.uid === hostId) ||
              p.micOn ||
              p.camOn ||
              p.screenSharing
          );

          const needConnection =
            roomMode !== 'kajian_besar' || localIsSpeaking || remoteIsHostOrSpeaking;

          if (!needConnection) {
            if (pcsRef.current.has(pid)) {
              closePeerConnection(pid);
            }
            return;
          }

          if (!pcsRef.current.has(pid) && localPeerId < pid) {
            void initiateOffer(pid);
          }
        });

        syncRemotePeersUI();
      },
      (err) => console.warn('Meet participants listener note:', err.message)
    );

    // Listen to signals addressed to this peer
    const signalsQuery = query(
      collection(db, 'meetRooms', roomId, 'signals'),
      where('to', '==', localPeerId)
    );
    const unsubSignals = onSnapshot(
      signalsQuery,
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const sigId = change.doc.id;
          if (processedSignalsRef.current.has(sigId)) return;
          processedSignalsRef.current.add(sigId);

          const signal = change.doc.data() as SignalDoc;
          const remotePeerId = signal.from;

          void (async () => {
            try {
              const pc = getOrCreatePeerConnection(remotePeerId);

              if (signal.type === 'offer') {
                const desc = signal.payload as RTCSessionDescriptionInit;
                if (pc.signalingState !== 'stable') {
                  try {
                    await pc.setLocalDescription({ type: 'rollback' });
                  } catch {
                    // ignore rollback errors on browsers that auto-handle
                  }
                }
                await pc.setRemoteDescription(new RTCSessionDescription(desc));
                await flushPendingIce(remotePeerId, pc);
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await sendSignal(remotePeerId, 'answer', {
                  type: answer.type,
                  sdp: answer.sdp
                });
              } else if (signal.type === 'answer') {
                if (pc.signalingState === 'have-local-offer') {
                  const desc = signal.payload as RTCSessionDescriptionInit;
                  await pc.setRemoteDescription(new RTCSessionDescription(desc));
                  await flushPendingIce(remotePeerId, pc);
                }
              } else if (signal.type === 'ice') {
                const cand = signal.payload as RTCIceCandidateInit;
                if (pc.remoteDescription && pc.remoteDescription.type) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                } else {
                  const q = pendingIceRef.current.get(remotePeerId) || [];
                  q.push(cand);
                  pendingIceRef.current.set(remotePeerId, q);
                }
              }
            } catch (e) {
              console.warn('WebRTC handleSignal note:', e);
            } finally {
              // Remove processed signal doc to keep Firestore tidy
              void deleteDoc(change.doc.ref).catch(() => {});
            }
          })();
        });
      },
      (err) => console.warn('Meet signals listener note:', err.message)
    );

    // Listen to room chat messages
    const unsubMessages = onSnapshot(
      collection(db, 'meetRooms', roomId, 'messages'),
      (snap) => {
        const list: MeetChatMessage[] = [];
        snap.forEach((d) => {
          list.push(d.data() as MeetChatMessage);
        });
        list.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
        setMessages(list);
      },
      (err) => console.warn('Meet messages listener note:', err.message)
    );

    const pcsMap = pcsRef.current;
    return () => {
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('online', handleOnlineOrVisible);
      document.removeEventListener('visibilitychange', handleOnlineOrVisible);
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      unsubParticipants();
      unsubSignals();
      unsubMessages();

      // Stop screen share if active
      if (screenTrackRef.current) {
        screenTrackRef.current.stop();
        screenTrackRef.current = null;
      }
      if (screenAudioTrackRef.current) {
        screenAudioTrackRef.current.stop();
        screenAudioTrackRef.current = null;
      }
      if (audioMixerCtxRef.current && audioMixerCtxRef.current.state !== 'closed') {
        void audioMixerCtxRef.current.close().catch(() => {});
        audioMixerCtxRef.current = null;
      }
      micGainRef.current = null;
      isScreenSharingRef.current = false;

      // Close all peer connections
      Array.from(pcsMap.keys()).forEach((pid) => closePeerConnection(pid));
      // Remove self from participants
      void deleteDoc(participantRef).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, roomId, user?.uid]);

  const updateLocalParticipant = useCallback(
    async (updates: Partial<MeetParticipant>) => {
      if (!db || !roomId || !peerIdRef.current || !joined) return;
      try {
        await updateDoc(doc(db, 'meetRooms', roomId, 'participants', peerIdRef.current), {
          ...updates,
          lastSeen: Date.now()
        });
      } catch {
        // ignore if already left
      }
    },
    [roomId, joined]
  );

  const toggleMic = useCallback(async () => {
    // If audio mixer is active (sharing screen with system audio), mute/unmute ONLY the mic gain
    // and keep underlying mic track enabled so shared video/PPT audio keeps playing seamlessly!
    if (micGainRef.current) {
      const next = !micOn;
      if (micTrackBeforeShareRef.current && micTrackBeforeShareRef.current.readyState === 'live') {
        micTrackBeforeShareRef.current.enabled = next;
      }
      if (audioMixerCtxRef.current && audioMixerCtxRef.current.state === 'suspended') {
        await audioMixerCtxRef.current.resume().catch(() => {});
      }
      micGainRef.current.gain.value = next ? 1 : 0;
      micOnRef.current = next;
      setMicOn(next);
      await updateLocalParticipant({ micOn: next });
      return;
    }

    const stream = localStreamRef.current;
    // Note: if screen share is active with screen audio ONLY (no mic yet), still allow acquiring mic
    const hasMicTrack = Boolean(
      stream &&
        stream
          .getAudioTracks()
          .some((t) => t.readyState === 'live' && t.id !== screenAudioTrackRef.current?.id)
    );

    if (!stream || !hasMicTrack) {
      // Try requesting microphone now
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: CLEAN_AUDIO_CONSTRAINTS
        });
        const newTrack = audioStream.getAudioTracks()[0];
        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream([newTrack]);
        }

        // If screen share with system audio is active, mix the newly acquired mic with screen audio
        if (isScreenSharingRef.current && screenAudioTrackRef.current?.readyState === 'live') {
          micTrackBeforeShareRef.current = newTrack;
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = new AudioCtx();
            audioMixerCtxRef.current = ctx;
            if (ctx.state === 'suspended') {
              await ctx.resume().catch(() => {});
            }
            const dest = ctx.createMediaStreamDestination();

            const micGain = createCleanMicChain(ctx, newTrack, dest);
            micGain.gain.value = 1;
            micGainRef.current = micGain;

            const screenSource = ctx.createMediaStreamSource(
              new MediaStream([screenAudioTrackRef.current])
            );
            const screenGain = ctx.createGain();
            screenGain.gain.value = 1;
            screenSource.connect(screenGain).connect(dest);

            const mixedAudioTrack = dest.stream.getAudioTracks()[0];
            if (mixedAudioTrack) {
              localStreamRef.current
                .getAudioTracks()
                .forEach((t) => localStreamRef.current?.removeTrack(t));
              localStreamRef.current.addTrack(mixedAudioTrack);
            }
          } catch {
            localStreamRef.current.addTrack(newTrack);
          }
        } else {
          localStreamRef.current.addTrack(newTrack);
        }

        const outboundAudioTrack = localStreamRef.current.getAudioTracks()[0] || newTrack;
        pcsRef.current.forEach((pc, pid) => {
          const audioTransceiver = pc
            .getTransceivers()
            .find((t) => t.receiver.track.kind === 'audio' || t.sender.track?.kind === 'audio');
          if (audioTransceiver) {
            const prevDir = audioTransceiver.direction;
            if (prevDir === 'recvonly' || prevDir === 'inactive') {
              audioTransceiver.direction = 'sendrecv';
            }
            void audioTransceiver.sender.replaceTrack(outboundAudioTrack);
            if (prevDir === 'recvonly' || prevDir === 'inactive') {
              void initiateOffer(pid, false);
            }
          } else if (localStreamRef.current) {
            pc.addTrack(outboundAudioTrack, localStreamRef.current);
            void initiateOffer(pid, false);
          }
        });
        setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
        micOnRef.current = true;
        setMicOn(true);
        setMediaError(null);
        await updateLocalParticipant({ micOn: true });
      } catch {
        setMediaError('Izin mikrofon ditolak atau tidak tersedia.');
      }
      return;
    }

    const next = !micOn;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    micOnRef.current = next;
    setMicOn(next);
    await updateLocalParticipant({ micOn: next });
  }, [micOn, localStreamRef, initiateOffer, updateLocalParticipant]);

  const applyVideoBitrateForPeers = useCallback((forScreenShare: boolean) => {
    const shouldCap =
      !forScreenShare &&
      (roomMode === 'kajian_besar' || participantsMapRef.current.size > 6);
    pcsRef.current.forEach((pc) => {
      pc.getSenders().forEach((sender) => {
        if (sender.track?.kind === 'video') {
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            if (forScreenShare) {
              params.encodings[0].maxBitrate = 1_500_000;
              params.encodings[0].maxFramerate = 30;
            } else {
              params.encodings[0].maxBitrate = shouldCap ? 220_000 : 800_000;
              params.encodings[0].maxFramerate = shouldCap ? 15 : 24;
            }
            void sender.setParameters(params).catch(() => {});
          } catch {
            // ignore unsupported browser parameter errors
          }
        }
      });
    });
  }, [roomMode]);

  const replaceOutboundTrack = useCallback(
    async (
      kind: 'video' | 'audio',
      track: MediaStreamTrack | null,
      deferRenegotiate = false
    ): Promise<Set<string>> => {
      const peersToOffer = new Set<string>();
      const entries = Array.from(pcsRef.current.entries());
      await Promise.all(
        entries.map(async ([pid, pc]) => {
          const transceiver = pc
            .getTransceivers()
            .find((t) => t.receiver.track.kind === kind || t.sender.track?.kind === kind);

          if (transceiver) {
            const prevDir = transceiver.direction;
            const needsDirectionUpgrade = Boolean(
              track && (prevDir === 'recvonly' || prevDir === 'inactive')
            );
            if (needsDirectionUpgrade) {
              transceiver.direction = 'sendrecv';
            }
            try {
              await transceiver.sender.replaceTrack(track);
            } catch {
              // ignore replaceTrack errors when peer closed mid-flight
            }
            if (needsDirectionUpgrade) {
              if (deferRenegotiate) {
                peersToOffer.add(pid);
              } else {
                await initiateOffer(pid, false);
              }
            }
          } else if (track && localStreamRef.current) {
            try {
              pc.addTrack(track, localStreamRef.current);
              if (deferRenegotiate) {
                peersToOffer.add(pid);
              } else {
                await initiateOffer(pid, false);
              }
            } catch {
              // ignore addTrack errors
            }
          }
        })
      );
      return peersToOffer;
    },
    [initiateOffer, localStreamRef]
  );

  const stopScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    if (screenTrack) {
      screenTrack.onended = null;
      screenTrack.stop();
      screenTrackRef.current = null;
    }

    const screenAudioTrack = screenAudioTrackRef.current;
    if (screenAudioTrack) {
      screenAudioTrack.stop();
      screenAudioTrackRef.current = null;
    }

    // Close Web Audio mixer if active
    if (audioMixerCtxRef.current) {
      if (audioMixerCtxRef.current.state !== 'closed') {
        void audioMixerCtxRef.current.close().catch(() => {});
      }
      audioMixerCtxRef.current = null;
    }
    micGainRef.current = null;

    // Restore original camera track if present & still live
    const camTrack = camTrackBeforeShareRef.current;
    camTrackBeforeShareRef.current = null;
    const hasLiveCam = Boolean(camTrack && camTrack.readyState === 'live');

    if (hasLiveCam && camTrack && localStreamRef.current) {
      camTrack.enabled = camOnRef.current;
      localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
      localStreamRef.current.addTrack(camTrack);
      await replaceOutboundTrack('video', camTrack, false);
    } else if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
      await replaceOutboundTrack('video', null, false);
      camOnRef.current = false;
      setCamOn(false);
    }

    // Restore original mic track if it was mixed
    const origMicTrack = micTrackBeforeShareRef.current;
    micTrackBeforeShareRef.current = null;
    if (origMicTrack && localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
      if (origMicTrack.readyState === 'live') {
        origMicTrack.enabled = micOnRef.current;
        localStreamRef.current.addTrack(origMicTrack);
        await replaceOutboundTrack('audio', origMicTrack, false);
      } else {
        await replaceOutboundTrack('audio', null, false);
      }
    }

    if (localStreamRef.current) {
      setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
    } else {
      setLocalDisplayStream(null);
    }

    isScreenSharingRef.current = false;
    setScreenSharing(false);
    setScreenShareHasAudio(false);
    applyVideoBitrateForPeers(false);
    await updateLocalParticipant({
      screenSharing: false,
      camOn: Boolean(hasLiveCam && camOnRef.current)
    });
  }, [localStreamRef, replaceOutboundTrack, applyVideoBitrateForPeers, updateLocalParticipant]);

  const startCustomShareStream = useCallback(
    async (shareStream: MediaStream, label?: string) => {
      const screenTrack = shareStream.getVideoTracks()[0];
      if (!screenTrack) {
        setMediaError('Tidak ditemukan tampilan video untuk dibagikan.');
        return false;
      }

      // Hint browser to prioritize crisp text for PPT/PDF/Word documents
      try {
        if ('contentHint' in screenTrack) {
          screenTrack.contentHint = 'detail';
        }
      } catch {
        // ignore if unsupported
      }

      const incomingAudioTrack = shareStream.getAudioTracks()[0] || null;
      screenTrackRef.current = screenTrack;
      screenAudioTrackRef.current = incomingAudioTrack;

      // Save current camera track before replacing
      const currentCamTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      camTrackBeforeShareRef.current = currentCamTrack;

      if (!localStreamRef.current) {
        localStreamRef.current = new MediaStream([screenTrack]);
      } else {
        localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
        localStreamRef.current.addTrack(screenTrack);
      }

      // Mix mic + shared screen/video audio so BOTH voice and PPT/video audio are transmitted!
      const peersToOffer = new Set<string>();
      if (incomingAudioTrack) {
        const currentMicTrack = localStreamRef.current.getAudioTracks()[0] || null;
        micTrackBeforeShareRef.current = currentMicTrack;

        if (currentMicTrack && currentMicTrack.readyState === 'live') {
          // Ensure raw mic track stays enabled while mixer gain handles mute/unmute
          currentMicTrack.enabled = true;
          try {
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const ctx = new AudioCtx();
            audioMixerCtxRef.current = ctx;
            if (ctx.state === 'suspended') {
              await ctx.resume().catch(() => {});
            }
            const dest = ctx.createMediaStreamDestination();

            // Mic path with anti-hum filter & independent gain so presenter can mute mic while video keeps playing
            const micGain = createCleanMicChain(ctx, currentMicTrack, dest);
            micGain.gain.value = micOnRef.current ? 1 : 0;
            micGainRef.current = micGain;

            // Screen/video audio path at full clarity
            const screenSource = ctx.createMediaStreamSource(new MediaStream([incomingAudioTrack]));
            const screenGain = ctx.createGain();
            screenGain.gain.value = 1;
            screenSource.connect(screenGain).connect(dest);

            const mixedAudioTrack = dest.stream.getAudioTracks()[0];
            if (mixedAudioTrack) {
              localStreamRef.current
                .getAudioTracks()
                .forEach((t) => localStreamRef.current?.removeTrack(t));
              localStreamRef.current.addTrack(mixedAudioTrack);
              const audioPeers = await replaceOutboundTrack('audio', mixedAudioTrack, true);
              audioPeers.forEach((p) => peersToOffer.add(p));
            }
          } catch {
            // Fallback: keep mic working if mixing fails, or send screen audio if no mic
            if (!micOnRef.current) {
              localStreamRef.current
                .getAudioTracks()
                .forEach((t) => localStreamRef.current?.removeTrack(t));
              localStreamRef.current.addTrack(incomingAudioTrack);
              const audioPeers = await replaceOutboundTrack('audio', incomingAudioTrack, true);
              audioPeers.forEach((p) => peersToOffer.add(p));
            }
          }
        } else {
          // No mic: send screen/video audio directly
          localStreamRef.current.addTrack(incomingAudioTrack);
          const audioPeers = await replaceOutboundTrack('audio', incomingAudioTrack, true);
          audioPeers.forEach((p) => peersToOffer.add(p));
        }
        setScreenShareHasAudio(true);
      } else {
        setScreenShareHasAudio(false);
      }

      const videoPeers = await replaceOutboundTrack('video', screenTrack, true);
      videoPeers.forEach((p) => peersToOffer.add(p));

      // Trigger at most ONE renegotiation offer per peer after both audio & video tracks are attached
      if (peersToOffer.size > 0) {
        await Promise.all(Array.from(peersToOffer).map((pid) => initiateOffer(pid, false)));
      }

      screenTrack.onended = () => {
        void stopScreenShare();
      };

      isScreenSharingRef.current = true;
      setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
      setScreenSharing(true);
      setMediaError(label || null);
      applyVideoBitrateForPeers(true);
      await updateLocalParticipant({ screenSharing: true, camOn: true });
      return true;
    },
    [localStreamRef, replaceOutboundTrack, stopScreenShare, applyVideoBitrateForPeers, updateLocalParticipant]
  );

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaError(
        'Browser ini belum mendukung berbagi layar langsung (biasanya pada browser HP tertentu). Gunakan Chrome di Laptop/PC untuk share PPT/Word/PDF, atau pilih menu "Presentasi File" untuk menampilkan Gambar / Video beserta suaranya.'
      );
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: 24, max: 30 }
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      await startCustomShareStream(displayStream);
    } catch (err) {
      // Fallback: if browser rejected advanced audio constraints on window share, try simpler request
      const errName = (err as { name?: string })?.name || '';
      if (errName === 'NotAllowedError' || errName === 'AbortError') {
        // User cancelled share picker dialog or denied permission
        return;
      }
      try {
        const fallbackStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true
        });
        await startCustomShareStream(fallbackStream);
      } catch (err2) {
        const err2Name = (err2 as { name?: string })?.name || '';
        if (err2Name === 'NotAllowedError' || err2Name === 'AbortError') return;
        try {
          const videoOnlyStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false
          });
          await startCustomShareStream(
            videoOnlyStream,
            'Layar berhasil dibagikan (tanpa audio sistem). Untuk membagikan suara video/PPT, pilih "Tab Chrome" dan centang "Bagikan audio tab".'
          );
        } catch (err3) {
          const err3Name = (err3 as { name?: string })?.name || '';
          if (err3Name !== 'NotAllowedError' && err3Name !== 'AbortError') {
            setMediaError(
              'Gagal memulai berbagi layar. Pastikan izin layar aktif atau gunakan menu "Presentasi File".'
            );
          }
        }
      }
    }
  }, [screenSharing, stopScreenShare, startCustomShareStream]);

  const toggleCam = useCallback(async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }

    const stream = localStreamRef.current;
    if (!stream || stream.getVideoTracks().length === 0) {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } }
        });
        const newTrack = videoStream.getVideoTracks()[0];
        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream([newTrack]);
        } else {
          localStreamRef.current.addTrack(newTrack);
        }
        pcsRef.current.forEach((pc, pid) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) {
            void sender.replaceTrack(newTrack);
          } else if (localStreamRef.current) {
            pc.addTrack(newTrack, localStreamRef.current);
            void initiateOffer(pid, false);
          }
        });
        setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
        camOnRef.current = true;
        setCamOn(true);
        setMediaError(null);
        await updateLocalParticipant({ camOn: true });
      } catch {
        setMediaError('Izin kamera ditolak atau tidak tersedia.');
      }
      return;
    }

    const next = !camOn;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    camOnRef.current = next;
    setCamOn(next);
    await updateLocalParticipant({ camOn: next });
  }, [screenSharing, stopScreenShare, camOn, facingMode, localStreamRef, initiateOffer, updateLocalParticipant]);

  const switchCamera = useCallback(async () => {
    if (screenSharing || !localStreamRef.current) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing, width: { ideal: 640 }, height: { ideal: 480 } }
      });
      const newTrack = videoStream.getVideoTracks()[0];
      newTrack.enabled = camOn;

      const oldTracks = localStreamRef.current.getVideoTracks();
      oldTracks.forEach((t) => {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      localStreamRef.current.addTrack(newTrack);

      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) void sender.replaceTrack(newTrack);
      });

      setFacingMode(nextFacing);
      setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
      setMediaError(null);
    } catch {
      setMediaError('Tidak dapat mengganti kamera pada perangkat ini.');
    }
  }, [screenSharing, facingMode, camOn, localStreamRef]);

  const toggleHandRaise = useCallback(async () => {
    const next = !handRaised;
    setHandRaised(next);
    await updateLocalParticipant({ handRaised: next });
  }, [handRaised, updateLocalParticipant]);

  const sendMessage = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || !db || !roomId || !user) return;
      const msg: MeetChatMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        senderUid: user.uid,
        senderName: user.fullName,
        senderRole: user.role,
        text: clean,
        sentAt: new Date().toISOString()
      };
      await setDoc(doc(db, 'meetRooms', roomId, 'messages', msg.id), msg);
    },
    [roomId, user]
  );

  const reconnectAll = useCallback(() => {
    pcsRef.current.forEach((pc, pid) => {
      try {
        pc.restartIce();
      } catch {
        // ignore
      }
      void initiateOffer(pid, true);
    });
  }, [initiateOffer]);

  const toggleAudioOnlyMode = useCallback(async () => {
    const next = !audioOnlyModeRef.current;
    audioOnlyModeRef.current = next;
    setAudioOnlyMode(next);

    if (next) {
      // Turn off local camera to save upload bandwidth
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t) => {
          t.enabled = false;
        });
      }
      camOnRef.current = false;
      setCamOn(false);
      await updateLocalParticipant({ camOn: false });
    }

    // Ask remote peers to pause/resume video stream via transceiver direction so weak networks only download ~24 kbps audio
    const pids = Array.from(pcsRef.current.keys());
    await Promise.all(
      pids.map(async (pid) => {
        const pc = pcsRef.current.get(pid);
        if (!pc) return;
        pc.getTransceivers().forEach((t) => {
          if (t.receiver.track.kind === 'video' || t.sender.track?.kind === 'video') {
            if (next) {
              t.direction = 'inactive';
            } else {
              const hasLocalVideo = Boolean(
                localStreamRef.current && localStreamRef.current.getVideoTracks().length > 0
              );
              t.direction = hasLocalVideo ? 'sendrecv' : 'recvonly';
            }
          }
        });
        await initiateOffer(pid, false);
      })
    );
  }, [initiateOffer, localStreamRef, updateLocalParticipant]);

  return {
    localPeerId: peerIdRef.current,
    localDisplayStream,
    remotePeers,
    messages,
    micOn,
    camOn,
    audioOnlyMode,
    networkUnstable,
    handRaised,
    screenSharing,
    screenShareHasAudio,
    facingMode,
    mediaError,
    clearMediaError: () => setMediaError(null),
    toggleMic,
    toggleCam,
    toggleAudioOnlyMode,
    switchCamera,
    toggleScreenShare,
    startCustomShareStream,
    stopScreenShare,
    toggleHandRaise,
    sendMessage,
    reconnectAll
  };
};
