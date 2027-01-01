import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Hash,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  Reply,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import {
  createChatRoom,
  deleteChatMessage,
  editChatMessage,
  markMessageRead,
  sendChatMessage,
  subscribeChatRooms,
  subscribeRoomMessages,
  toggleMessageReaction,
} from '../services/ichatService';
import { listCollectionPage, where } from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import {
  isStaffRole,
  type ChatRoomType,
  type CrmClient,
  type CrmStaffPublic,
  type IChatMessage,
  type IChatRoom,
} from '../types/crm';

const QUICK_EMOJIS = ['👍', '✅', '❤️', '🔥', '👀'];

const AVATAR_COLORS = [
  'bg-blue-600 text-white',
  'bg-emerald-600 text-white',
  'bg-indigo-600 text-white',
  'bg-teal-600 text-white',
  'bg-slate-700 text-white',
  'bg-amber-600 text-white',
];

function getInitials(name: string): string {
  const clean = name.replace(/[#↔]/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'IC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function toJsDate(val: unknown): Date | null {
  if (!val || typeof val !== 'object' || !('toDate' in val)) return null;
  try {
    return (val as { toDate: () => Date }).toDate();
  } catch {
    return null;
  }
}

function formatClock(val: unknown): string {
  const dt = toJsDate(val);
  if (!dt) return '';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatRoomTimestamp(val: unknown): string {
  const dt = toJsDate(val);
  if (!dt) return '';
  const now = new Date();
  const isToday = dt.toDateString() === now.toDateString();
  if (isToday) return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dt.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatDateDivider(dt: Date | null): string {
  if (!dt) return 'Today';
  const now = new Date();
  if (dt.toDateString() === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dt.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return dt.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

interface IChatPageProps {
  initialRoomId?: string | null;
  onConsumeInitialRoom?: () => void;
}

export const IChatPage: React.FC<IChatPageProps> = ({
  initialRoomId,
  onConsumeInitialRoom,
}) => {
  const { profile, authReady } = useAuth();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();

  const [rooms, setRooms] = useState<IChatRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(initialRoomId || null);
  const [messages, setMessages] = useState<IChatMessage[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [roomSearch, setRoomSearch] = useState('');
  const [activeMessageMenuId, setActiveMessageMenuId] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [attachLabel, setAttachLabel] = useState('');
  const [attachUrl, setAttachUrl] = useState('');
  const [showAttach, setShowAttach] = useState(false);
  const [replyTo, setReplyTo] = useState<IChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<IChatMessage | null>(null);

  const [newRoomModal, setNewRoomModal] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [roomForm, setRoomForm] = useState({
    name: '',
    type: 'channel' as ChatRoomType,
    dmTargetUid: '',
    clientId: '',
  });

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const canStartChat = profile ? hasCapability('start_chat', profile.role) : false;
  const effectiveClientIds = getEffectiveClientIds(profile);
  const hasClientAccounts = effectiveClientIds.length > 0;

  useEffect(() => {
    if (initialRoomId) {
      setSelectedRoomId(initialRoomId);
      setMobileShowChat(true);
      onConsumeInitialRoom?.();
    }
  }, [initialRoomId, onConsumeInitialRoom]);

  useEffect(() => {
    if (!authReady || !profile) return;
    const unsub = subscribeChatRooms(
      {
        uid: profile.uid,
        role: profile.role,
        clientIds: effectiveClientIds,
      },
      (items) => {
        setRooms(items);
        setSelectedRoomId((prev) => {
          if (initialRoomId && items.some((r) => r.id === initialRoomId)) {
            return initialRoomId;
          }
          if (prev && items.some((r) => r.id === prev)) return prev;
          return items[0]?.id ?? null;
        });
      },
      (err) => {
        console.warn('iChat rooms listener error:', err);
      },
    );

    void listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50)
      .then((res) => setStaff(res.items))
      .catch(() => {});

    if (isStaffRole(profile.role)) {
      void listCollectionPage<CrmClient>('crm_clients', [], 50)
        .then((res) => setClients(res.items))
        .catch(() => {});
    } else if (effectiveClientIds.length > 0) {
      void listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', effectiveClientIds)], 25)
        .then((res) => setClients(res.items))
        .catch(() => {});
    }

    return unsub;
  }, [authReady, profile]);

  useEffect(() => {
    if (!authReady || !profile || !selectedRoomId) {
      setMessages([]);
      return;
    }
    setActiveMessageMenuId(null);
    const unsub = subscribeRoomMessages(
      selectedRoomId,
      (msgs) => {
        setMessages(msgs);
        const last = msgs[msgs.length - 1];
        if (last && !(last.readBy || []).includes(profile.uid)) {
          void markMessageRead(selectedRoomId, last.id, profile.uid);
        }
      },
      (err) => {
        console.warn('iChat messages listener error:', err);
      },
    );
    return unsub;
  }, [authReady, profile, selectedRoomId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedRoomId]);

  const openStartChatModal = () => {
    const defaultType: ChatRoomType = isStaff ? 'channel' : hasClientAccounts ? 'client' : 'dm';
    setRoomForm({
      name: '',
      type: defaultType,
      dmTargetUid: '',
      clientId: clients[0]?.id || getEffectiveClientIds(profile)[0] || '',
    });
    setNewRoomModal(true);
  };

  const activeRoom = rooms.find((r) => r.id === selectedRoomId) || null;

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.lastMessageText || '').toLowerCase().includes(q),
    );
  }, [rooms, roomSearch]);

  const channels = filteredRooms.filter((r) => r.type === 'channel');
  const clientRooms = filteredRooms.filter((r) => r.type === 'client');
  const dms = filteredRooms.filter((r) => r.type === 'dm');

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !selectedRoomId) return;
    const clean = draft.trim();
    if (!clean && !attachUrl.trim()) return;

    try {
      if (editingMsg) {
        await editChatMessage(selectedRoomId, editingMsg.id, clean);
        setEditingMsg(null);
      } else {
        await sendChatMessage({
          roomId: selectedRoomId,
          senderUid: profile.uid,
          senderName: profile.displayName,
          text: clean || attachLabel || 'Shared link',
          replyToId: replyTo?.id,
          attachmentLabel: attachLabel.trim() || undefined,
          attachmentUrl: attachUrl.trim() || undefined,
        });
        const targetRoom = rooms.find((r) => r.id === selectedRoomId);
        if (targetRoom) {
          void notifyActivity({
            eventType: 'chat_message',
            category: 'chat',
            title: `New message in ${targetRoom.name}`,
            body: `${profile.displayName}: ${(clean || attachLabel || 'Shared a link').slice(0, 180)}`,
            linkTab: 'ichat',
            actorUid: profile.uid,
            actorName: profile.displayName,
            recipientUids: targetRoom.memberUids.filter((id) => id !== profile.uid),
            notifyAgencyLeadership: !isStaff || targetRoom.type === 'client',
            clientName: targetRoom.clientId
              ? clients.find((c) => c.id === targetRoom.clientId)?.name
              : undefined,
          });
        }
      }
      setDraft('');
      setAttachLabel('');
      setAttachUrl('');
      setShowAttach(false);
      setReplyTo(null);
      inputRef.current?.focus();
    } catch (err) {
      showToast('Message could not be sent', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!isStaff && roomForm.type === 'channel') return;

    if (roomForm.type === 'dm' && !roomForm.dmTargetUid) {
      showToast('Select someone to message', 'error');
      return;
    }
    if (roomForm.type === 'client' && !roomForm.clientId) {
      showToast('Choose a client account for this room', 'error');
      return;
    }

    setCreatingRoom(true);
    try {
      const targetStaff = staff.find((s) => s.uid === roomForm.dmTargetUid);
      const selectedClient = clients.find((c) => c.id === roomForm.clientId);

      let roomName = roomForm.name.trim();
      let memberUids: string[] = [profile.uid];
      let clientId: string | undefined = undefined;

      if (roomForm.type === 'dm') {
        memberUids = [profile.uid, roomForm.dmTargetUid];
        roomName = isStaff
          ? targetStaff?.displayName || roomName || 'Direct Message'
          : `${profile.displayName} ↔ ${targetStaff?.displayName || 'Agency Team'}`;
      } else if (roomForm.type === 'client') {
        clientId = roomForm.clientId;
        if (!roomName) {
          roomName = selectedClient ? `${selectedClient.name} Support` : 'Client Support';
        }
      }

      const id = await createChatRoom({
        name: roomName,
        type: roomForm.type,
        clientId,
        memberUids,
        createdBy: profile.uid,
      });
      void notifyActivity({
        eventType: 'chat_message',
        category: 'chat',
        title: roomForm.type === 'dm' ? `New direct chat from ${profile.displayName}` : `New room: ${roomName}`,
        body:
          roomForm.type === 'dm'
            ? `${profile.displayName} started a direct conversation with you in iChat.`
            : `${profile.displayName} opened a new ${roomForm.type} chat room: ${roomName}.`,
        linkTab: 'ichat',
        actorUid: profile.uid,
        actorName: profile.displayName,
        recipientUids: memberUids.filter((uid) => uid !== profile.uid),
        notifyAgencyLeadership: !isStaff && roomForm.type === 'client',
        clientName: selectedClient?.name,
      });
      setSelectedRoomId(id);
      setMobileShowChat(true);
      setNewRoomModal(false);
      setRoomForm({
        name: '',
        type: isStaff ? 'channel' : hasClientAccounts ? 'client' : 'dm',
        dmTargetUid: '',
        clientId: clients[0]?.id || '',
      });
      showToast(roomForm.type === 'dm' ? 'Chat started' : 'Room created', 'success');
    } catch (err) {
      showToast('Could not start chat', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setCreatingRoom(false);
    }
  };

  const renderRoomAvatar = (r: IChatRoom, sizeClass = 'w-11 h-11') => {
    if (r.type === 'channel') {
      return (
        <span
          className={`${sizeClass} rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0`}
        >
          <Hash className="w-4.5 h-4.5" />
        </span>
      );
    }
    if (r.type === 'client') {
      return (
        <span
          className={`${sizeClass} rounded-full bg-accent-soft text-accent flex items-center justify-center shrink-0`}
        >
          <Users className="w-4.5 h-4.5" />
        </span>
      );
    }
    return (
      <span
        className={`${sizeClass} rounded-full ${getAvatarTone(r.id || r.name)} font-semibold text-xs flex items-center justify-center shrink-0`}
      >
        {getInitials(r.name)}
      </span>
    );
  };

  const renderRoomItem = (r: IChatRoom) => {
    const active = r.id === selectedRoomId;
    const ts = formatRoomTimestamp(r.lastMessageAt);
    return (
      <button
        key={r.id}
        type="button"
        onClick={() => {
          setSelectedRoomId(r.id);
          setMobileShowChat(true);
        }}
        className={`w-full text-left px-3 py-2.5 min-h-[64px] rounded-xl flex items-center gap-3 transition-colors ${
          active
            ? 'bg-accent-soft/80 dark:bg-accent-soft text-slate-900 dark:text-white'
            : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
        }`}
      >
        {renderRoomAvatar(r)}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className={`text-[13px] truncate ${active ? 'font-bold text-accent' : 'font-semibold'}`}>
              {r.name}
            </p>
            {ts && (
              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                {ts}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {r.lastMessageText || (r.type === 'client' ? 'Support & project room' : r.type === 'dm' ? 'Direct message' : 'Team channel')}
          </p>
        </div>
      </button>
    );
  };

  return (
    <div className="h-[calc(100dvh-7rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] md:h-[calc(100dvh-6.8rem)] min-h-[420px] bg-white dark:bg-slate-900 md:border border-slate-200 dark:border-slate-800 md:rounded-2xl overflow-hidden flex md:shadow-xs">
      {/* Left Inbox Sidebar */}
      <aside
        className={`${
          mobileShowChat ? 'hidden md:flex' : 'flex'
        } w-full md:w-[320px] lg:w-[340px] shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900`}
      >
        {/* Inbox Header */}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight">
                iChat
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {rooms.length} conversation{rooms.length === 1 ? '' : 's'}
              </p>
            </div>
            {canStartChat && (
              <button
                type="button"
                onClick={openStartChatModal}
                className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
                aria-label={isStaff ? 'New chat' : 'Start chat'}
              >
                <Plus className="w-3.5 h-3.5" />
                {isStaff ? 'New' : 'Start Chat'}
              </button>
            )}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={roomSearch}
              onChange={(e) => setRoomSearch(e.target.value)}
              placeholder="Search chats..."
              className="w-full h-9 pl-9 pr-8 rounded-full bg-slate-100 dark:bg-slate-800/90 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
            {roomSearch && (
              <button
                type="button"
                onClick={() => setRoomSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Conversations List */}
        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3">
          {clientRooms.length > 0 && (
            <div className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {isStaff ? 'Client Rooms' : 'Support & Project Rooms'}
              </p>
              {clientRooms.map(renderRoomItem)}
            </div>
          )}
          {dms.length > 0 && (
            <div className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Direct Messages
              </p>
              {dms.map(renderRoomItem)}
            </div>
          )}
          {channels.length > 0 && (
            <div className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Team Channels
              </p>
              {channels.map(renderRoomItem)}
            </div>
          )}
          {filteredRooms.length === 0 && (
            <div className="text-center py-12 px-4 space-y-3">
              <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
                <MessageSquare className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {roomSearch.trim()
                  ? 'No chats match your search.'
                  : isStaff
                    ? 'No rooms yet. Create a channel, client room, or DM.'
                    : 'No conversations yet. Message our agency team anytime.'}
              </p>
              {!roomSearch.trim() && canStartChat && (
                <button
                  type="button"
                  onClick={openStartChatModal}
                  className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Start a Chat
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Chat Conversation Pane */}
      <section className={`${mobileShowChat ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0`}>
        {activeRoom ? (
          <>
            {/* Sticky Chat Header */}
            <header className="px-3 sm:px-4 h-16 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setMobileShowChat(false)}
                className="md:hidden min-w-[40px] min-h-[40px] -ml-1 flex items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Back to chats"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              {renderRoomAvatar(activeRoom, 'w-10 h-10')}
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate leading-tight">
                  {activeRoom.name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {activeRoom.type === 'client'
                    ? 'Client Support Room'
                    : activeRoom.type === 'dm'
                      ? 'Direct Message'
                      : 'Agency Team Channel'}
                  {activeRoom.memberUids?.length ? ` · ${activeRoom.memberUids.length} participants` : ''}
                </p>
              </div>
            </header>

            {/* Message Thread Canvas */}
            <div
              className="flex-1 overflow-y-auto ichat-canvas px-3 sm:px-5 py-4 space-y-1.5"
              onClick={() => setActiveMessageMenuId(null)}
            >
              {messages.map((msg, idx) => {
                const isOwn = msg.senderUid === profile?.uid;
                const prevMsg = idx > 0 ? messages[idx - 1] : null;
                const msgDate = toJsDate(msg.createdAt);
                const prevDate = prevMsg ? toJsDate(prevMsg.createdAt) : null;
                const showDateDivider =
                  !prevMsg ||
                  (msgDate && prevDate && msgDate.toDateString() !== prevDate.toDateString());
                const isFirstInGroup =
                  showDateDivider || !prevMsg || prevMsg.senderUid !== msg.senderUid;
                const parentMsg = msg.replyToId
                  ? messages.find((m) => m.id === msg.replyToId)
                  : undefined;
                const isReadByOthers = Boolean(isOwn && msg.readBy && msg.readBy.length > 1);
                const menuOpen = activeMessageMenuId === msg.id;

                return (
                  <React.Fragment key={msg.id}>
                    {showDateDivider && (
                      <div className="flex justify-center py-2.5">
                        <span className="px-3 py-1 rounded-full bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80 text-[10px] font-semibold text-slate-500 dark:text-slate-400 shadow-2xs">
                          {formatDateDivider(msgDate)}
                        </span>
                      </div>
                    )}

                    <div
                      className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'} ${
                        isFirstInGroup ? 'mt-2.5' : 'mt-0.5'
                      }`}
                    >
                      <div
                        className={`flex items-end gap-2 max-w-[88%] sm:max-w-[74%] ${
                          isOwn ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        {/* Sender Avatar for incoming group messages */}
                        {!isOwn && (
                          <div className="w-7 shrink-0">
                            {isFirstInGroup && (
                              <span
                                className={`w-7 h-7 rounded-full ${getAvatarTone(
                                  msg.senderUid || msg.senderName,
                                )} text-[10px] font-bold flex items-center justify-center`}
                                title={msg.senderName}
                              >
                                {getInitials(msg.senderName)}
                              </span>
                            )}
                          </div>
                        )}

                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMessageMenuId((cur) => (cur === msg.id ? null : msg.id));
                          }}
                          className={`relative px-3.5 py-2 text-[14px] leading-snug shadow-2xs cursor-pointer select-text transition-transform ${
                            isOwn
                              ? `bg-accent text-white rounded-2xl ${isFirstInGroup ? 'rounded-tr-sm' : ''}`
                              : `bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200/70 dark:border-slate-700/70 rounded-2xl ${
                                  isFirstInGroup ? 'rounded-tl-sm' : ''
                                }`
                          }`}
                        >
                          {!isOwn && isFirstInGroup && activeRoom.type !== 'dm' && (
                            <p className="text-[11px] font-bold text-accent mb-0.5">
                              {msg.senderName}
                            </p>
                          )}

                          {parentMsg && (
                            <div
                              className={`text-[11px] mb-1.5 px-2.5 py-1.5 rounded-lg border-l-2 ${
                                isOwn
                                  ? 'bg-white/15 border-white/70 text-white/90'
                                  : 'bg-slate-100 dark:bg-slate-900/70 border-accent text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <p className="font-semibold text-[10px]">{parentMsg.senderName}</p>
                              <p className="truncate max-w-[220px]">{parentMsg.text}</p>
                            </div>
                          )}

                          <p className="whitespace-pre-wrap break-words">{msg.text}</p>

                          {msg.attachmentUrl && (
                            <a
                              href={msg.attachmentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className={`mt-2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium underline underline-offset-2 ${
                                isOwn
                                  ? 'bg-white/15 text-white hover:bg-white/25'
                                  : 'bg-slate-100 dark:bg-slate-900 text-accent hover:opacity-90'
                              }`}
                            >
                              <Link2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[220px]">
                                {msg.attachmentLabel || msg.attachmentUrl}
                              </span>
                            </a>
                          )}

                          {/* Inline Timestamp + WhatsApp Check / CheckCheck Read Receipt */}
                          <div
                            className={`flex items-center justify-end gap-1 mt-1 text-[10px] font-mono tabular-nums ${
                              isOwn ? 'text-white/75' : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {msg.edited && <span className="font-sans italic">edited</span>}
                            <span>{formatClock(msg.createdAt)}</span>
                            {isOwn &&
                              (isReadByOthers ? (
                                <CheckCheck className="w-3.5 h-3.5 text-sky-200" aria-label="Read" />
                              ) : (
                                <Check className="w-3.5 h-3.5 text-white/70" aria-label="Sent" />
                              ))}
                          </div>
                        </div>
                      </div>

                      {/* Reaction Pills + Tap/Hover Action Bar */}
                      <div
                        className={`flex items-center gap-1 mt-1 flex-wrap ${
                          isOwn ? 'mr-1 justify-end' : 'ml-9 justify-start'
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {Object.entries(msg.reactions || {}).map(([emoji, uids]) =>
                          uids.length > 0 ? (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() =>
                                profile && void toggleMessageReaction(activeRoom.id, msg, emoji, profile.uid)
                              }
                              className={`text-[11px] px-2 py-0.5 rounded-full border shadow-2xs transition-colors ${
                                profile && uids.includes(profile.uid)
                                  ? 'border-accent bg-accent-soft text-accent font-semibold'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {emoji} {uids.length}
                            </button>
                          ) : null,
                        )}

                        <div
                          className={`${
                            menuOpen ? 'flex' : 'hidden group-hover:flex'
                          } items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm`}
                        >
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                if (profile) {
                                  void toggleMessageReaction(activeRoom.id, msg, em, profile.uid);
                                }
                                setActiveMessageMenuId(null);
                              }}
                              className="w-7 h-7 text-sm rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
                              title={`React ${em}`}
                            >
                              {em}
                            </button>
                          ))}
                          <span className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(msg);
                              setActiveMessageMenuId(null);
                              inputRef.current?.focus();
                            }}
                            className="w-7 h-7 rounded-full text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
                            title="Reply"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                          {isOwn && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsg(msg);
                                  setDraft(msg.text);
                                  setActiveMessageMenuId(null);
                                  inputRef.current?.focus();
                                }}
                                className="w-7 h-7 rounded-full text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center"
                                title="Edit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  void deleteChatMessage(activeRoom.id, msg.id);
                                  setActiveMessageMenuId(null);
                                }}
                                className="w-7 h-7 rounded-full text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
              {messages.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full min-h-[220px] text-center px-6 gap-2">
                  {renderRoomAvatar(activeRoom, 'w-14 h-14')}
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100 mt-1">
                    {activeRoom.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                    Send your first message below — conversations sync live across web and mobile.
                  </p>
                </div>
              )}
              <div ref={endRef} />
            </div>

            {/* Sticky WhatsApp-style Bottom Composer */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="border-t border-slate-200 dark:border-slate-800 px-3 py-2.5 space-y-2 bg-white dark:bg-slate-900 shrink-0"
            >
              {(replyTo || editingMsg) && (
                <div className="flex items-center justify-between gap-2 text-xs bg-slate-100 dark:bg-slate-800 px-3 py-2 rounded-xl border-l-2 border-accent">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold text-accent">
                      {editingMsg ? 'Editing message' : `Replying to ${replyTo?.senderName}`}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 truncate">
                      {editingMsg ? editingMsg.text : replyTo?.text}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(null);
                      setEditingMsg(null);
                      if (editingMsg) setDraft('');
                    }}
                    className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700 shrink-0"
                    aria-label="Cancel reply or edit"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {showAttach && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={attachLabel}
                    onChange={(e) => setAttachLabel(e.target.value)}
                    placeholder="Link label (e.g. Figma Draft)"
                    className="h-9 px-3.5 text-xs rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                  <input
                    type="url"
                    value={attachUrl}
                    onChange={(e) => setAttachUrl(e.target.value)}
                    placeholder="https://..."
                    className="h-9 px-3.5 text-xs rounded-full border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAttach((v) => !v)}
                  className={`w-10 h-10 flex items-center justify-center rounded-full transition-colors shrink-0 ${
                    showAttach
                      ? 'bg-accent-soft text-accent'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Attach link"
                  aria-label="Attach link"
                >
                  <Link2 className="w-4.5 h-4.5" />
                </button>
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 h-10 px-4 text-sm rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:bg-white dark:focus:bg-slate-900 transition-colors"
                />
                <button
                  type="submit"
                  disabled={!draft.trim() && !attachUrl.trim()}
                  className="w-10 h-10 rounded-full bg-accent hover:bg-accent-hover disabled:opacity-45 text-white inline-flex items-center justify-center shrink-0 transition-colors shadow-xs"
                  aria-label={editingMsg ? 'Save message' : 'Send message'}
                >
                  {editingMsg ? <Check className="w-4.5 h-4.5" /> : <Send className="w-4 h-4 -ml-0.5" />}
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-6 ichat-canvas">
            <div className="w-14 h-14 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-accent flex items-center justify-center shadow-xs">
              <MessageSquare className="w-6 h-6" />
            </div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Your Conversations
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              {isStaff
                ? 'Select a room from the sidebar or start a new direct message or client support thread.'
                : 'Message your agency team directly or open a project support room anytime.'}
            </p>
            {canStartChat && (
              <button
                type="button"
                onClick={openStartChatModal}
                className="inline-flex items-center gap-1.5 px-5 h-10 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                {isStaff ? 'New Chat' : 'Start a Chat'}
              </button>
            )}
          </div>
        )}
      </section>

      <Modal
        open={newRoomModal}
        onClose={() => setNewRoomModal(false)}
        title={isStaff ? 'Create iChat Room' : 'Start a Chat'}
        description={
          isStaff
            ? 'Launch a team channel, client room, or direct message.'
            : 'Reach your agency account team via direct message or a dedicated project room.'
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setNewRoomModal(false)}
              className="px-4 py-2 text-xs font-medium rounded-full border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="room-form"
              disabled={creatingRoom}
              className="px-5 py-2 text-xs font-semibold rounded-full bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
            >
              {creatingRoom ? 'Starting...' : isStaff ? 'Create' : 'Start Chat'}
            </button>
          </>
        }
      >
        <form id="room-form" onSubmit={(e) => void handleCreateRoom(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Chat Type
            </label>
            <select
              value={roomForm.type}
              onChange={(e) => setRoomForm({ ...roomForm, type: e.target.value as ChatRoomType })}
              className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {isStaff && <option value="channel">Team Channel</option>}
              {(isStaff || hasClientAccounts) && (
                <option value="client">
                  {isStaff ? 'Client Room' : 'Project / Support Room'}
                </option>
              )}
              <option value="dm">
                {isStaff ? 'Direct Message' : 'Direct Message with Agency Team'}
              </option>
            </select>
          </div>

          {roomForm.type === 'dm' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isStaff ? 'Team Member' : 'Choose Team Member'}
              </label>
              <select
                required
                value={roomForm.dmTargetUid}
                onChange={(e) => setRoomForm({ ...roomForm, dmTargetUid: e.target.value })}
                className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">Choose person...</option>
                {staff
                  .filter((s) => s.uid !== profile?.uid)
                  .map((s) => (
                    <option key={s.uid} value={s.uid}>
                      {s.displayName} ({s.role})
                    </option>
                  ))}
              </select>
              {staff.filter((s) => s.uid !== profile?.uid).length === 0 && (
                <p className="text-[11px] text-amber-600 mt-1">
                  No team members are listed yet. Ask your agency owner to sign in once so their account appears here.
                </p>
              )}
            </div>
          )}

          {roomForm.type === 'client' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Client Account
                </label>
                <select
                  required
                  value={roomForm.clientId}
                  onChange={(e) => setRoomForm({ ...roomForm, clientId: e.target.value })}
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="">Select account...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Topic / Room Name
                </label>
                <input
                  required
                  maxLength={120}
                  value={roomForm.name}
                  onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })}
                  placeholder="e.g. Q1 Campaign Support"
                  className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
            </>
          )}

          {roomForm.type === 'channel' && isStaff && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Channel Name
              </label>
              <input
                required
                value={roomForm.name}
                onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })}
                placeholder="paid-media"
                className="w-full h-10 px-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
};
