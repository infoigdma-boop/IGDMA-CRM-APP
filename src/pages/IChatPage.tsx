import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Hash,
  Link2,
  Pencil,
  Plus,
  Reply,
  Send,
  Trash2,
  User,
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
      }
    );

    // Load non-PII staff list so BOTH staff and clients can start direct chats with the team
    void listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50)
      .then((res) => setStaff(res.items))
      .catch(() => {});

    // Load permitted client accounts for creating client support/project rooms
    if (isStaffRole(profile.role)) {
      void listCollectionPage<CrmClient>('crm_clients', [], 50)
        .then((res) => setClients(res.items))
        .catch(() => {});
    } else if (effectiveClientIds.length > 0) {
      void listCollectionPage<CrmClient>(
        'crm_clients',
        [where('id', 'in', effectiveClientIds)],
        25
      )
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
      }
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
    } catch (err) {
      showToast('Message could not be sent', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    // Enforce client constraints clearly in UI as well as Firestore rules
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

  const channels = rooms.filter((r) => r.type === 'channel');
  const clientRooms = rooms.filter((r) => r.type === 'client');
  const dms = rooms.filter((r) => r.type === 'dm');

  const formatTime = (val: unknown) => {
    if (!val || typeof val !== 'object' || !('toDate' in val)) return '';
    return (val as { toDate: () => Date }).toDate().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const renderRoomItem = (r: IChatRoom) => {
    const active = r.id === selectedRoomId;
    const Icon = r.type === 'channel' ? Hash : r.type === 'client' ? Users : User;
    return (
      <button
        key={r.id}
        type="button"
        onClick={() => {
          setSelectedRoomId(r.id);
          setMobileShowChat(true);
        }}
        className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg flex items-center gap-2.5 transition-colors ${
          active
            ? 'bg-accent-soft text-accent'
            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0 opacity-75" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium truncate">{r.name}</p>
          {r.lastMessageText && (
            <p className="text-[11px] text-slate-400 truncate">{r.lastMessageText}</p>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="h-[calc(100dvh-11rem)] md:h-[calc(100dvh-7.5rem)] min-h-[480px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex">
      {/* Left Room Sidebar */}
      <aside
        className={`${
          mobileShowChat ? 'hidden md:flex' : 'flex'
        } w-full md:w-72 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900`}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">iChat</h2>
          {canStartChat && (
            <button
              type="button"
              onClick={openStartChatModal}
              className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg bg-accent hover:bg-accent-hover text-white text-[11px] font-medium transition-colors"
              aria-label={isStaff ? 'New room' : 'Start chat'}
            >
              <Plus className="w-3.5 h-3.5" />
              {isStaff ? 'New' : 'Start Chat'}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {channels.length > 0 && (
            <div>
              <p className="px-3 mb-1 text-[11px] font-medium text-slate-400">Channels</p>
              <div className="space-y-0.5">{channels.map(renderRoomItem)}</div>
            </div>
          )}
          {clientRooms.length > 0 && (
            <div>
              <p className="px-3 mb-1 text-[11px] font-medium text-slate-400">
                {isStaff ? 'Client Rooms' : 'Support & Project Rooms'}
              </p>
              <div className="space-y-0.5">{clientRooms.map(renderRoomItem)}</div>
            </div>
          )}
          {dms.length > 0 && (
            <div>
              <p className="px-3 mb-1 text-[11px] font-medium text-slate-400">Direct Messages</p>
              <div className="space-y-0.5">{dms.map(renderRoomItem)}</div>
            </div>
          )}
          {rooms.length === 0 && (
            <div className="text-center py-8 px-4 space-y-3">
              <p className="text-xs text-slate-500">
                {isStaff
                  ? 'No rooms available yet. Load Starter Data on the Dashboard or create a new channel.'
                  : 'No conversations yet. Start a direct chat or support room with our agency team.'}
              </p>
              <button
                type="button"
                onClick={openStartChatModal}
                className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Start a Chat
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Right Chat Stream */}
      <section className={`${mobileShowChat ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0`}>
        {activeRoom ? (
          <>
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileShowChat(false)}
                className="md:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Back to rooms"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeRoom.name}
                </h3>
                <p className="text-[11px] text-slate-500 capitalize">
                  {activeRoom.type === 'client' ? 'Client support room' : activeRoom.type === 'dm' ? 'Direct message' : 'Team channel'} · Live sync
                </p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {messages.map((msg) => {
                const isOwn = msg.senderUid === profile?.uid;
                const parentMsg = msg.replyToId
                  ? messages.find((m) => m.id === msg.replyToId)
                  : undefined;
                return (
                  <div
                    key={msg.id}
                    className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-2 mb-1 text-[11px] text-slate-400">
                      <span className="font-medium text-slate-600 dark:text-slate-300">
                        {msg.senderName}
                      </span>
                      <span className="font-mono">{formatTime(msg.createdAt)}</span>
                      {msg.edited && <span>(edited)</span>}
                    </div>
                    <div
                      className={`max-w-[85%] sm:max-w-[70%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed border ${
                        isOwn
                          ? 'bg-accent text-white border-accent'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {parentMsg && (
                        <div className={`text-[11px] mb-1.5 pb-1 border-b ${isOwn ? 'border-white/30 text-white/80' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>
                          Replying to {parentMsg.senderName}: {parentMsg.text.slice(0, 60)}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                      {msg.attachmentUrl && (
                        <a
                          href={msg.attachmentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`mt-2 inline-flex items-center gap-1 text-xs underline ${isOwn ? 'text-white/90' : 'text-accent'}`}
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          {msg.attachmentLabel || msg.attachmentUrl}
                        </a>
                      )}
                    </div>

                    {/* Reactions + Actions */}
                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                      {Object.entries(msg.reactions || {}).map(([emoji, uids]) =>
                        uids.length > 0 ? (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() =>
                              profile && void toggleMessageReaction(activeRoom.id, msg, emoji, profile.uid)
                            }
                            className={`text-[11px] px-1.5 py-0.5 rounded border ${
                              profile && uids.includes(profile.uid)
                                ? 'border-accent bg-accent-soft'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800'
                            }`}
                          >
                            {emoji} {uids.length}
                          </button>
                        ) : null
                      )}

                      <div className="hidden group-hover:flex items-center gap-0.5">
                        {QUICK_EMOJIS.slice(0, 3).map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() =>
                              profile && void toggleMessageReaction(activeRoom.id, msg, em, profile.uid)
                            }
                            className="p-1 text-xs rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={`React ${em}`}
                          >
                            {em}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setReplyTo(msg)}
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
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
                              }}
                              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteChatMessage(activeRoom.id, msg.id)}
                              className="p-1 text-slate-400 hover:text-rose-600"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                      {isOwn && msg.readBy && msg.readBy.length > 1 && (
                        <span className="text-[10px] text-slate-400">
                          Read by {msg.readBy.length - 1}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {messages.length === 0 && (
                <p className="text-center text-xs text-slate-400 py-10">
                  No messages yet in {activeRoom.name}. Start the conversation.
                </p>
              )}
              <div ref={endRef} />
            </div>

            <form
              onSubmit={(e) => void handleSend(e)}
              className="border-t border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-white dark:bg-slate-900"
            >
              {(replyTo || editingMsg) && (
                <div className="flex items-center justify-between text-xs text-slate-500 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 rounded-lg">
                  <span className="truncate">
                    {editingMsg ? `Editing message` : `Replying to ${replyTo?.senderName}: ${replyTo?.text.slice(0, 50)}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(null);
                      setEditingMsg(null);
                      if (editingMsg) setDraft('');
                    }}
                    className="ml-2 text-slate-400 hover:text-slate-700"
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
                    className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <input
                    type="url"
                    value={attachUrl}
                    onChange={(e) => setAttachUrl(e.target.value)}
                    placeholder="https://..."
                    className="h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAttach((v) => !v)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Attach link"
                >
                  <Link2 className="w-4 h-4" />
                </button>
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Message ${activeRoom.name}...`}
                  className="flex-1 h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-accent/30"
                />
                <button
                  type="submit"
                  className="min-w-[44px] h-10 px-4 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">{editingMsg ? 'Save' : 'Send'}</span>
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 p-6">
            <p className="text-xs text-slate-500 max-w-xs">
              {isStaff
                ? 'Select a channel or conversation from the left, or start a new room.'
                : 'Message your account team directly or open a project support room anytime.'}
            </p>
            {canStartChat && (
              <button
                type="button"
                onClick={openStartChatModal}
                className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                {isStaff ? 'New Room' : 'Start a Chat'}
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
              className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="room-form"
              disabled={creatingRoom}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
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
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                  className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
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
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
};
