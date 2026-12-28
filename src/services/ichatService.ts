import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../config/firebase';
import { clampStr, makeId, stripUndefined } from './firestoreService';
import type { ChatRoomType, IChatMessage, IChatRoom } from '../types/crm';

export function subscribeChatRooms(
  onRooms: (rooms: IChatRoom[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'ichat_rooms'), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const rooms = snapshot.docs.map(
        (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as IChatRoom
      );
      rooms.sort((a, b) => {
        const order = { channel: 0, client: 1, dm: 2 };
        if (order[a.type] !== order[b.type]) return order[a.type] - order[b.type];
        return a.name.localeCompare(b.name);
      });
      onRooms(rooms);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, 'ichat_rooms');
    }
  );
}

export function subscribeRoomMessages(
  roomId: string,
  onMessages: (messages: IChatMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `ichat_rooms/${roomId}/messages`;
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as IChatMessage)
        .reverse();
      onMessages(items);
    },
    (error) => {
      if (onError) onError(error);
      else handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function createChatRoom(params: {
  name: string;
  type: ChatRoomType;
  clientId?: string;
  memberUids: string[];
  createdBy: string;
}): Promise<string> {
  const id = makeId(params.type === 'channel' ? 'ch' : params.type === 'client' ? 'cl' : 'dm');
  const cleanName =
    params.type === 'channel'
      ? `#${clampStr(params.name.replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-'), 60)}`
      : clampStr(params.name, 120);
  try {
    await setDoc(
      doc(db, 'ichat_rooms', id),
      stripUndefined({
        id,
        name: cleanName,
        type: params.type,
        clientId: params.clientId ? clampStr(params.clientId, 128) : undefined,
        memberUids: Array.from(new Set(params.memberUids)).slice(0, 100),
        lastMessageText: `Room created`,
        lastMessageAt: serverTimestamp(),
        createdBy: params.createdBy,
      })
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ichat_rooms/${id}`);
  }
}

export async function sendChatMessage(params: {
  roomId: string;
  senderUid: string;
  senderName: string;
  text: string;
  replyToId?: string;
  attachmentLabel?: string;
  attachmentUrl?: string;
}): Promise<string> {
  const msgId = makeId('msg');
  const path = `ichat_rooms/${params.roomId}/messages/${msgId}`;
  const cleanText = clampStr(params.text, 4000);
  try {
    await setDoc(
      doc(db, 'ichat_rooms', params.roomId, 'messages', msgId),
      stripUndefined({
        id: msgId,
        senderUid: params.senderUid,
        senderName: clampStr(params.senderName, 120),
        text: cleanText,
        replyToId: params.replyToId ? clampStr(params.replyToId, 128) : undefined,
        attachmentLabel: params.attachmentLabel ? clampStr(params.attachmentLabel, 160) : undefined,
        attachmentUrl: params.attachmentUrl ? clampStr(params.attachmentUrl, 1000) : undefined,
        reactions: {},
        readBy: [params.senderUid],
        edited: false,
        createdAt: serverTimestamp(),
      })
    );
    await updateDoc(doc(db, 'ichat_rooms', params.roomId), {
      lastMessageText: clampStr(cleanText || params.attachmentLabel || 'Attachment', 400),
      lastMessageAt: serverTimestamp(),
    });
    return msgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function editChatMessage(roomId: string, messageId: string, text: string): Promise<void> {
  const path = `ichat_rooms/${roomId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'ichat_rooms', roomId, 'messages', messageId), {
      text: clampStr(text, 4000),
      edited: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteChatMessage(roomId: string, messageId: string): Promise<void> {
  const path = `ichat_rooms/${roomId}/messages/${messageId}`;
  try {
    await deleteDoc(doc(db, 'ichat_rooms', roomId, 'messages', messageId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function toggleMessageReaction(
  roomId: string,
  message: IChatMessage,
  emoji: string,
  userUid: string
): Promise<void> {
  const path = `ichat_rooms/${roomId}/messages/${message.id}`;
  const currentMap: Record<string, string[]> = { ...(message.reactions || {}) };
  const existingUsers = currentMap[emoji] || [];
  if (existingUsers.includes(userUid)) {
    const next = existingUsers.filter((u) => u !== userUid);
    if (next.length === 0) delete currentMap[emoji];
    else currentMap[emoji] = next;
  } else {
    currentMap[emoji] = [...existingUsers, userUid].slice(0, 100);
  }
  try {
    await updateDoc(doc(db, 'ichat_rooms', roomId, 'messages', message.id), {
      reactions: currentMap,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markMessageRead(roomId: string, messageId: string, userUid: string): Promise<void> {
  const path = `ichat_rooms/${roomId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'ichat_rooms', roomId, 'messages', messageId), {
      readBy: arrayUnion(userUid),
    });
  } catch {
    // Non-blocking read receipt
  }
}

export async function updateRoomMembership(roomId: string, userUid: string, add: boolean): Promise<void> {
  const path = `ichat_rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'ichat_rooms', roomId), {
      memberUids: add ? arrayUnion(userUid) : arrayRemove(userUid),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
