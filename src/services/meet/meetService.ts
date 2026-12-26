import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  getDocs,
  Unsubscribe
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { MeetRoom, MeetRoomCategory, MeetRoomMode, MeetRoomStatus, UserProfile } from '@/types';

const MEET_ROOMS_COLLECTION = 'meetRooms';
const LOCAL_STORAGE_KEY = 'iq_meet_rooms_v1';

const loadLocalRooms = (): MeetRoom[] => {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const saveLocalRooms = (rooms: MeetRoom[]) => {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(rooms));
  } catch {
    // ignore storage quota errors
  }
};

export const generateMeetCode = (): string => {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `IQ-${num}`;
};

export const subscribeMeetRooms = (callback: (rooms: MeetRoom[]) => void): Unsubscribe => {
  if (!db) {
    callback(loadLocalRooms());
    return () => {};
  }

  const colRef = collection(db, MEET_ROOMS_COLLECTION);
  return onSnapshot(
    colRef,
    (snap) => {
      const rooms: MeetRoom[] = [];
      snap.forEach((d) => {
        rooms.push(d.data() as MeetRoom);
      });
      rooms.sort((a, b) => {
        const order: Record<MeetRoomStatus, number> = { live: 0, scheduled: 1, ended: 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime();
      });
      saveLocalRooms(rooms);
      callback(rooms);
    },
    (err) => {
      console.warn('Firestore meetRooms listener note:', err.message);
      callback(loadLocalRooms());
    }
  );
};

export const subscribeMeetRoomById = (
  roomId: string,
  callback: (room: MeetRoom | null) => void
): Unsubscribe => {
  if (!db) {
    const local = loadLocalRooms().find((r) => r.id === roomId || r.code.toUpperCase() === roomId.toUpperCase()) || null;
    callback(local);
    return () => {};
  }

  return onSnapshot(
    doc(db, MEET_ROOMS_COLLECTION, roomId),
    (snap) => {
      if (snap.exists()) {
        callback(snap.data() as MeetRoom);
      } else {
        callback(null);
      }
    },
    (err) => {
      console.warn('Firestore single meetRoom listener note:', err.message);
      callback(null);
    }
  );
};

export const findMeetRoomByCodeOrId = async (codeOrId: string): Promise<MeetRoom | null> => {
  const clean = codeOrId.trim();
  if (!clean) return null;

  if (!db) {
    return (
      loadLocalRooms().find(
        (r) => r.id === clean || r.code.toUpperCase() === clean.toUpperCase()
      ) || null
    );
  }

  // First try direct ID lookup
  const allRoomsSnap = await getDocs(collection(db, MEET_ROOMS_COLLECTION));
  let matched: MeetRoom | null = null;
  allRoomsSnap.forEach((d) => {
    const data = d.data() as MeetRoom;
    if (data.id === clean || data.code.toUpperCase() === clean.toUpperCase()) {
      matched = data;
    }
  });
  return matched;
};

export interface CreateMeetRoomInput {
  title: string;
  description: string;
  category: MeetRoomCategory;
  roomMode?: MeetRoomMode;
  scheduledAt?: string;
  startImmediately: boolean;
  pin?: string;
  activityId?: string;
  maxParticipants?: number;
  externalUrl?: string;
}

export const createMeetRoom = async (
  input: CreateMeetRoomInput,
  host: UserProfile
): Promise<MeetRoom> => {
  const now = new Date().toISOString();
  const id = `meet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const code = generateMeetCode();

  const room: MeetRoom = {
    id,
    code,
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category,
    roomMode: input.roomMode || (input.maxParticipants && input.maxParticipants > 10 ? 'kajian_besar' : 'interaktif'),
    hostId: host.uid,
    hostName: host.fullName,
    hostRole: host.role,
    status: input.startImmediately ? 'live' : 'scheduled',
    ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
    ...(input.startImmediately ? { startedAt: now } : {}),
    ...(input.pin?.trim() ? { pin: input.pin.trim() } : {}),
    ...(input.activityId ? { activityId: input.activityId } : {}),
    ...(input.externalUrl?.trim() ? { externalUrl: input.externalUrl.trim() } : {}),
    maxParticipants: input.maxParticipants || 50,
    createdAt: now,
    updatedAt: now
  };

  const local = loadLocalRooms();
  saveLocalRooms([room, ...local]);

  if (db) {
    await setDoc(doc(db, MEET_ROOMS_COLLECTION, room.id), room);
  }
  return room;
};

export const updateMeetRoomStatus = async (roomId: string, status: MeetRoomStatus): Promise<void> => {
  const now = new Date().toISOString();
  const updates: Partial<MeetRoom> = {
    status,
    updatedAt: now,
    ...(status === 'live' ? { startedAt: now } : {}),
    ...(status === 'ended' ? { endedAt: now } : {})
  };

  const local = loadLocalRooms().map((r) => (r.id === roomId ? { ...r, ...updates } : r));
  saveLocalRooms(local);

  if (db) {
    await updateDoc(doc(db, MEET_ROOMS_COLLECTION, roomId), updates);
  }
};

export const deleteMeetRoom = async (roomId: string): Promise<void> => {
  const local = loadLocalRooms().filter((r) => r.id !== roomId);
  saveLocalRooms(local);

  if (db) {
    // Cleanup subcollections best-effort
    const subs = ['participants', 'signals', 'messages'];
    for (const sub of subs) {
      try {
        const snap = await getDocs(collection(db, MEET_ROOMS_COLLECTION, roomId, sub));
        const deletes: Promise<void>[] = [];
        snap.forEach((d) => deletes.push(deleteDoc(d.ref)));
        await Promise.all(deletes);
      } catch {
        // ignore subcollection cleanup warnings
      }
    }
    await deleteDoc(doc(db, MEET_ROOMS_COLLECTION, roomId));
  }
};

export const subscribeActiveParticipantCounts = (
  callback: (counts: Record<string, number>) => void
): Unsubscribe => {
  if (!db) return () => {};
  const roomsQuery = query(collection(db, MEET_ROOMS_COLLECTION), where('status', '==', 'live'));
  const roomUnsubs = new Map<string, Unsubscribe>();
  const countsMap: Record<string, number> = {};

  const unsubRooms = onSnapshot(roomsQuery, (snap) => {
    const activeIds = new Set<string>();
    snap.forEach((d) => {
      const id = d.id;
      activeIds.add(id);
      if (!roomUnsubs.has(id) && db) {
        const pUnsub = onSnapshot(
          collection(db, MEET_ROOMS_COLLECTION, id, 'participants'),
          (pSnap) => {
            const cutoff = Date.now() - 45_000;
            let count = 0;
            pSnap.forEach((pd) => {
              const p = pd.data();
              if ((p.lastSeen || 0) > cutoff) count += 1;
            });
            countsMap[id] = count;
            callback({ ...countsMap });
          },
          () => {}
        );
        roomUnsubs.set(id, pUnsub);
      }
    });

    // Clean up listeners for rooms no longer live
    roomUnsubs.forEach((unsub, id) => {
      if (!activeIds.has(id)) {
        unsub();
        roomUnsubs.delete(id);
        delete countsMap[id];
      }
    });
    callback({ ...countsMap });
  });

  return () => {
    unsubRooms();
    roomUnsubs.forEach((u) => u());
    roomUnsubs.clear();
  };
};
