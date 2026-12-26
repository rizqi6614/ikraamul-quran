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
  iceCandidatePoolSize: 10
};

const HEARTBEAT_MS = 12_000;
const STALE_PEER_MS = 45_000;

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
  roomMode = 'interaktif',
  hostId,
  localStreamRef
}: UseWebRTCRoomOptions) => {
  const peerIdRef = useRef<string>('');
  if (!peerIdRef.current && user) {
    peerIdRef.current = `${user.uid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  const [micOn, setMicOn] = useState(initialMicOn);
  const [camOn, setCamOn] = useState(initialCamOn);
  const [handRaised, setHandRaised] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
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
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const camTrackBeforeShareRef = useRef<MediaStreamTrack | null>(null);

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

  const closePeerConnection = useCallback((remotePeerId: string) => {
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
  }, []);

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
        const targetStream = remoteStreamsRef.current.get(remotePeerId) || new MediaStream();
        if (event.streams && event.streams[0]) {
          event.streams[0].getTracks().forEach((track) => {
            if (!targetStream.getTracks().some((t) => t.id === track.id)) {
              targetStream.addTrack(track);
            }
          });
        } else if (event.track) {
          if (!targetStream.getTracks().some((t) => t.id === event.track.id)) {
            targetStream.addTrack(event.track);
          }
        }
        remoteStreamsRef.current.set(remotePeerId, targetStream);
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
          // Adaptive bitrate cap for larger rooms so phones & Wi-Fi stay smooth
          const shouldCap = roomMode === 'kajian_besar' || participantsMapRef.current.size > 6;
          pc.getSenders().forEach((sender) => {
            if (sender.track?.kind === 'video') {
              try {
                const params = sender.getParameters();
                if (!params.encodings || params.encodings.length === 0) {
                  params.encodings = [{}];
                }
                params.encodings[0].maxBitrate = shouldCap ? 220_000 : 800_000;
                params.encodings[0].maxFramerate = shouldCap ? 15 : 24;
                void sender.setParameters(params).catch(() => {});
              } catch {
                // ignore unsupported browser parameter errors
              }
            }
          });
        } else if (pc.connectionState === 'failed') {
          try {
            pc.restartIce();
          } catch {
            // ignore restart error
          }
        }
      };

      return pc;
    },
    [attachLocalTracks, sendSignal, syncRemotePeersUI, roomMode]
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
        if (!hasVideoSender) pc.addTransceiver('video', { direction: 'recvonly' });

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

  // Sync initial mic/cam toggles to active tracks
  useEffect(() => {
    if (!joined) return;
    setMicOn(initialMicOn);
    setCamOn(initialCamOn);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = initialMicOn;
      });
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = initialCamOn;
      });
      setLocalDisplayStream(localStreamRef.current);
    }
  }, [joined, initialMicOn, initialCamOn, localStreamRef]);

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
    const stream = localStreamRef.current;
    if (!stream || stream.getAudioTracks().length === 0) {
      // Try requesting microphone now
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
        const newTrack = audioStream.getAudioTracks()[0];
        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream([newTrack]);
        } else {
          localStreamRef.current.addTrack(newTrack);
        }
        pcsRef.current.forEach((pc, pid) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            void sender.replaceTrack(newTrack);
          } else if (localStreamRef.current) {
            pc.addTrack(newTrack, localStreamRef.current);
            void initiateOffer(pid, false);
          }
        });
        setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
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
    setMicOn(next);
    await updateLocalParticipant({ micOn: next });
  }, [micOn, localStreamRef, initiateOffer, updateLocalParticipant]);

  const stopScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    if (screenTrack) {
      screenTrack.stop();
      screenTrackRef.current = null;
    }
    const camTrack = camTrackBeforeShareRef.current;
    camTrackBeforeShareRef.current = null;

    if (camTrack && localStreamRef.current) {
      // Replace back on every peer connection
      pcsRef.current.forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) void sender.replaceTrack(camTrack);
      });
      // Replace track inside localStream
      localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
      localStreamRef.current.addTrack(camTrack);
      camTrack.enabled = camOn;
      setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
    } else if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
      setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
      setCamOn(false);
    }

    setScreenSharing(false);
    await updateLocalParticipant({ screenSharing: false, camOn: Boolean(camTrack && camOn) });
  }, [camOn, localStreamRef, updateLocalParticipant]);

  const toggleScreenShare = useCallback(async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaError('Berbagi layar tidak didukung di browser ini.');
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      screenTrackRef.current = screenTrack;

      const currentCamTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      camTrackBeforeShareRef.current = currentCamTrack;

      if (!localStreamRef.current) {
        localStreamRef.current = new MediaStream([screenTrack]);
      } else {
        localStreamRef.current.getVideoTracks().forEach((t) => localStreamRef.current?.removeTrack(t));
        localStreamRef.current.addTrack(screenTrack);
      }

      pcsRef.current.forEach((pc, pid) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          void sender.replaceTrack(screenTrack);
        } else if (localStreamRef.current) {
          pc.addTrack(screenTrack, localStreamRef.current);
          void initiateOffer(pid, false);
        }
      });

      screenTrack.onended = () => {
        void stopScreenShare();
      };

      setLocalDisplayStream(new MediaStream(localStreamRef.current.getTracks()));
      setScreenSharing(true);
      setMediaError(null);
      await updateLocalParticipant({ screenSharing: true, camOn: true });
    } catch {
      // User cancelled share dialog
    }
  }, [screenSharing, localStreamRef, stopScreenShare, initiateOffer, updateLocalParticipant]);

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
    pcsRef.current.forEach((_pc, pid) => {
      void initiateOffer(pid, true);
    });
  }, [initiateOffer]);

  return {
    localPeerId: peerIdRef.current,
    localDisplayStream,
    remotePeers,
    messages,
    micOn,
    camOn,
    handRaised,
    screenSharing,
    facingMode,
    mediaError,
    clearMediaError: () => setMediaError(null),
    toggleMic,
    toggleCam,
    switchCamera,
    toggleScreenShare,
    toggleHandRaise,
    sendMessage,
    reconnectAll
  };
};
