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
import { listCollectionPage } from '../services/firestoreService';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import {
  isStaffRole,
  type ChatRoomType,
  type CrmStaffPublic,
  type IChatMessage,
  type IChatRoom,
} from '../types/crm';

const QUICK_EMOJIS = ['👍', '✅', '❤️', '🔥', '👀'];

export const IChatPage: React.FC = () => {
  const { profile, authReady } = useAuth();
  const { showToast } = useToast();

  const [rooms, setRooms] = useState<IChatRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [messages, setMessages] = useState<IChatMessage[]>([]);
  const [staff, setStaff] = useState<CrmStaffPublic[]>([]);
  const [mobileShowChat, setMobileShowChat] = useState(false);

  const [draft, setDraft] = useState('');
  const [attachLabel, setAttachLabel] = useState('');
  const [attachUrl, setAttachUrl] = useState('');
  const [showAttach, setShowAttach] = useState(false);
  const [replyTo, setReplyTo] = useState<IChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<IChatMessage | null>(null);

  const [newRoomModal, setNewRoomModal] = useState(false);
  const [roomForm, setRoomForm] = useState({
    name: '',
    type: 'channel' as ChatRoomType,
    dmTargetUid: '',
  });

  const endRef = useRef<HTMLDivElement>(null);

  const isStaff = profile ? isStaffRole(profile.role) : false;

  useEffect(() => {
    if (!authReady || !profile) return;
    const unsub = subscribeChatRooms(
      (items) => {
        setRooms(items);
        setSelectedRoomId((prev) => {
          if (prev && items.some((r) => r.id === prev)) return prev;
          return items[0]?.id ?? null;
        });
      },
      (err) => {
        console.warn('iChat rooms listener error:', err);
      }
    );
    if (isStaffRole(profile.role)) {
      void listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50)
        .then((res) => setStaff(res.items))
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
    if (!profile || !isStaff) return;
    try {
      const members =
        roomForm.type === 'dm' && roomForm.dmTargetUid
          ? [profile.uid, roomForm.dmTargetUid]
          : [profile.uid];
      const dmName =
        roomForm.type === 'dm'
          ? staff.find((s) => s.uid === roomForm.dmTargetUid)?.displayName || roomForm.name || 'Direct Message'
          : roomForm.name;
      const id = await createChatRoom({
        name: dmName,
        type: roomForm.type,
        memberUids: members,
        createdBy: profile.uid,
      });
      setSelectedRoomId(id);
      setMobileShowChat(true);
      setNewRoomModal(false);
      setRoomForm({ name: '', type: 'channel', dmTargetUid: '' });
      showToast('Room created', 'success');
    } catch (err) {
      showToast('Could not create room', 'error', err instanceof Error ? err.message : undefined);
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
            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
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
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">iChat Rooms</h2>
          {isStaff && (
            <button
              type="button"
              onClick={() => setNewRoomModal(true)}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
              aria-label="New room"
            >
              <Plus className="w-4 h-4" />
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
              <p className="px-3 mb-1 text-[11px] font-medium text-slate-400">Client Rooms</p>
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
            <p className="text-xs text-slate-500 text-center py-8 px-4">
              No rooms available yet. Load Starter Data on the Dashboard to create #general, #sales, #finance, and #management.
            </p>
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
                  {activeRoom.type} · Live sync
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
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {parentMsg && (
                        <div className={`text-[11px] mb-1.5 pb-1 border-b ${isOwn ? 'border-blue-400/50 text-blue-100' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>
                          Replying to {parentMsg.senderName}: {parentMsg.text.slice(0, 60)}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                      {msg.attachmentUrl && (
                        <a
                          href={msg.attachmentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`mt-2 inline-flex items-center gap-1 text-xs underline ${isOwn ? 'text-blue-100' : 'text-blue-600 dark:text-blue-400'}`}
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
                                ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60'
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
                  className="flex-1 h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                <button
                  type="submit"
                  className="min-w-[44px] h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">{editingMsg ? 'Save' : 'Send'}</span>
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-slate-400 p-6">
            Select a room to start messaging.
          </div>
        )}
      </section>

      <Modal
        open={newRoomModal}
        onClose={() => setNewRoomModal(false)}
        title="Create iChat Room"
        footer={
          <>
            <button type="button" onClick={() => setNewRoomModal(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">Cancel</button>
            <button type="submit" form="room-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">Create</button>
          </>
        }
      >
        <form id="room-form" onSubmit={(e) => void handleCreateRoom(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Room Type</label>
            <select
              value={roomForm.type}
              onChange={(e) => setRoomForm({ ...roomForm, type: e.target.value as ChatRoomType })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="channel">Team Channel</option>
              <option value="dm">Direct Message</option>
            </select>
          </div>
          {roomForm.type === 'dm' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Team Member</label>
              <select
                required
                value={roomForm.dmTargetUid}
                onChange={(e) => setRoomForm({ ...roomForm, dmTargetUid: e.target.value })}
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="">Choose colleague...</option>
                {staff
                  .filter((s) => s.uid !== profile?.uid)
                  .map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.role})</option>)}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Channel Name</label>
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
