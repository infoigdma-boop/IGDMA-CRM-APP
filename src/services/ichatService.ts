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
  where,
  type Query,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../config/firebase';
import { clampStr, makeId, stripUndefined } from './firestoreService';
import type { ChatRoomType, IChatMessage, IChatRoom, UserRole } from '../types/crm';

export interface ChatRoomSubscriptionUser {
  uid: string;
  role: UserRole;
  clientIds: string[];
}

export function subscribeChatRooms(
  user: ChatRoomSubscriptionUser,
  onRooms: (rooms: IChatRoom[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const col = collection(db, 'ichat_rooms');
  const queries: Query[] = [];

  if (user.role === 'Owner' || user.role === 'Admin') {
    queries.push(query(col, limit(50)));
  } else if (user.role === 'Client') {
    queries.push(
      query(col, where('type', '==', 'dm'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
    const ids = (user.clientIds || []).slice(0, 10);
    if (ids.length > 0) {
      queries.push(
        query(col, where('type', '==', 'client'), where('clientId', 'in', ids), limit(30))
      );
    }
  } else if (user.role === 'Manager') {
    queries.push(query(col, where('type', '==', 'channel'), limit(25)));
    queries.push(query(col, where('type', '==', 'client'), limit(40)));
    queries.push(
      query(col, where('type', '==', 'dm'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
  } else if (user.role === 'Finance') {
    queries.push(query(col, where('type', '==', 'channel'), limit(25)));
    queries.push(
      query(col, where('type', '==', 'client'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
    queries.push(
      query(col, where('type', '==', 'dm'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
  } else if (user.role === 'Sales') {
    queries.push(query(col, where('type', '==', 'channel'), where('name', '!=', '#finance'), limit(25)));
    queries.push(query(col, where('type', '==', 'client'), limit(40)));
    queries.push(
      query(col, where('type', '==', 'dm'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
  } else {
    // Team Member
    queries.push(query(col, where('type', '==', 'channel'), where('name', '!=', '#finance'), limit(25)));
    queries.push(
      query(col, where('type', '==', 'client'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
    queries.push(
      query(col, where('type', '==', 'dm'), where('memberUids', 'array-contains', user.uid), limit(30))
    );
  }

  const buckets = new Map<number, IChatRoom[]>();

  const emitMerged = () => {
    const merged = new Map<string, IChatRoom>();
    for (const list of buckets.values()) {
      for (const room of list) merged.set(room.id, room);
    }
    const rooms = Array.from(merged.values());
    rooms.sort((a, b) => {
      const order = { channel: 0, client: 1, dm: 2 };
      if (order[a.type] !== order[b.type]) return order[a.type] - order[b.type];
      return a.name.localeCompare(b.name);
    });
    onRooms(rooms);
  };

  const unsubs = queries.map((q, idx) =>
    onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map(
          (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as IChatRoom
        );
        buckets.set(idx, list);
        emitMerged();
      },
      (error) => {
        if (onError) onError(error);
        else handleFirestoreError(error, OperationType.LIST, 'ichat_rooms');
      }
    )
  );

  return () => {
    for (const unsub of unsubs) unsub();
  };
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

export async function createOrderKickoffChat(params: {
  orderId: string;
  orderNumber: string;
  serviceName: string;
  packageTier?: string;
  projectName: string;
  priceUsd: number;
  depositAmount: number;
  depositPercent: number;
  deliveryDays: number;
  requirements?: string;
  billingCycle: string;
  clientId: string;
  clientName?: string;
  actorUid: string;
  actorName: string;
  existingRoomId?: string;
}): Promise<string> {
  const roomId = params.existingRoomId || makeId('cl');
  const roomName = clampStr(`Order ${params.orderNumber} · ${params.serviceName}`, 120);

  if (!params.existingRoomId) {
    try {
      await setDoc(
        doc(db, 'ichat_rooms', roomId),
        stripUndefined({
          id: roomId,
          name: roomName,
          type: 'client',
          clientId: params.clientId,
          memberUids: [params.actorUid],
          lastMessageText: `Order ${params.orderNumber} initiated — Talk first then close the deal!`,
          lastMessageAt: serverTimestamp(),
          createdBy: params.actorUid,
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `ichat_rooms/${roomId}`);
    }
  }

  const msgId = makeId('msg');
  const kickoffText = [
    `🎯 NEW SERVICE ORDER PLACED (${params.orderNumber})`,
    `📦 Service: ${params.serviceName}${params.packageTier ? ` (${params.packageTier} Tier)` : ''}`,
    `📁 Project: ${params.projectName}`,
    `💵 Total Price: $${params.priceUsd.toLocaleString()} USD`,
    params.billingCycle === 'monthly'
      ? `💳 Payment Terms: Monthly Retainer — Month 1 (50% Kickoff Deposit: $${params.depositAmount.toLocaleString()} / 50% Delivery Balance: $${(params.priceUsd - params.depositAmount).toLocaleString()})`
      : `💳 Payment Terms: ${params.depositPercent === 100 ? `Full 100% Upfront ($${params.priceUsd.toLocaleString()})` : `Milestone Split (${params.depositPercent}% Deposit: $${params.depositAmount.toLocaleString()})`}`,
    `⏱ Delivery Target: ${params.deliveryDays > 0 ? `${params.deliveryDays} Days` : 'Standard Ongoing'}`,
    params.requirements ? `📝 Client Brief / Requirements:\n${params.requirements}` : '',
    `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `💬 Fiverr-Style Collaboration Note:\n"Order initiated! As with top platforms like Fiverr & Upwork, let's talk through all deliverables, brand assets, and milestone expectations first right here in chat to align before closing the deal and starting delivery!"`,
  ].filter(Boolean).join('\n\n');

  try {
    await setDoc(
      doc(db, 'ichat_rooms', roomId, 'messages', msgId),
      stripUndefined({
        id: msgId,
        senderUid: params.actorUid,
        senderName: clampStr(params.actorName, 120),
        text: clampStr(kickoffText, 4000),
        reactions: {},
        readBy: [params.actorUid],
        edited: false,
        createdAt: serverTimestamp(),
      })
    );
    await updateDoc(doc(db, 'ichat_rooms', roomId), {
      lastMessageText: clampStr(`Order ${params.orderNumber}: Talk first then close the deal`, 400),
      lastMessageAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ichat_rooms/${roomId}/messages/${msgId}`);
  }

  return roomId;
}
