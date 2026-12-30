import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  ChevronRight,
  FolderKanban,
  ImagePlus,
  LayoutDashboard,
  MessageCircle,
  Pin,
  Plus,
  Search,
  Send,
  Share2,
  SlidersHorizontal,
  ThumbsUp,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import { useToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Modal';
import { ProfilePhotoActionModal } from '../components/profile/ProfilePhotoActionModal';
import {
  addFeedComment,
  createFeedPost,
  deleteFeedComment,
  deleteFeedPost,
  FEED_REACTIONS,
  getUserReactionForPost,
  isStaffRole,
  listPostReactions,
  subscribeClientPublicProfiles,
  subscribeFeedPosts,
  subscribePostComments,
  syncClientPublicMomentumSnapshots,
  toggleFeedReaction,
  togglePinFeedPost,
} from '../services/feedService';
import { getEffectiveClientIds } from '../utils/clientScope';
import {
  DEFAULT_FEED_GROUPS,
  isOwnerOrAdminRole,
  type AppTab,
  type CrmClientPublicProfile,
  type CrmFeedComment,
  type CrmFeedPost,
  type CrmFeedReaction,
  type Currency,
  type FeedGroupConfig,
  type FeedReactionType,
} from '../types/crm';

interface FeedPageProps {
  onNavigate: (tab: AppTab, adminSection?: 'feed_groups') => void;
  isGuest?: boolean;
  onRequireAuth?: (mode?: 'signin' | 'signup', reason?: string) => void;
}

const CURRENCY_SYMBOLS: Record<Currency, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  BDT: '৳',
  AUD: 'A$',
  CAD: 'C$',
};

function formatMoney(amount: number | undefined, currency: Currency = 'USD'): string {
  const safe = Number(amount);
  if (!Number.isFinite(safe) || safe < 0) return `${CURRENCY_SYMBOLS[currency] || '$'}0`;
  const sym = CURRENCY_SYMBOLS[currency] || '$';
  const hasCents = Math.abs(safe % 1) > 0.001;
  return `${sym}${safe.toLocaleString(undefined, {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

function formatRelativeTime(ts: CrmFeedPost['createdAt'] | CrmFeedComment['createdAt']): string {
  const ms = ts?.toMillis?.();
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getInitials(name: string): string {
  const parts = (name || 'M').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

const FeedAvatar: React.FC<{
  name: string;
  photoUrl?: string;
  size?: 'sm' | 'md';
  tone?: 'agency' | 'client';
}> = ({ name, photoUrl, size = 'md', tone = 'client' }) => {
  const [failed, setFailed] = useState(false);
  const dim = size === 'sm' ? 'w-8 h-8 text-[11px]' : 'w-10 h-10 text-xs';
  const bg =
    tone === 'agency'
      ? 'bg-slate-900 dark:bg-sky-900 text-white'
      : 'bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-200 border border-blue-200/70 dark:border-blue-800/70';

  if (photoUrl && !failed) {
    return (
      <div className={`${dim} rounded-full overflow-hidden shrink-0 bg-slate-200 dark:bg-slate-800`}>
        <img
          src={photoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${dim} rounded-full shrink-0 flex items-center justify-center font-semibold tracking-tight ${bg}`}
      aria-hidden="true"
    >
      {getInitials(name)}
    </div>
  );
};

const PostImageGrid: React.FC<{ urls: string[] }> = ({ urls }) => {
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const valid = urls.filter((u) => !broken[u]);
  if (valid.length === 0) return null;

  if (valid.length === 1) {
    return (
      <div className="bg-slate-100 dark:bg-slate-800 overflow-hidden max-h-[420px]">
        <img
          src={valid[0]}
          alt="Post attachment"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken((prev) => ({ ...prev, [valid[0]]: true }))}
          className="w-full max-h-[420px] object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`grid gap-0.5 bg-slate-200 dark:bg-slate-800 ${
        valid.length === 2 ? 'grid-cols-2' : 'grid-cols-2'
      }`}
    >
      {valid.slice(0, 3).map((url, idx) => (
        <div
          key={url}
          className={`bg-slate-100 dark:bg-slate-900 overflow-hidden ${
            valid.length === 3 && idx === 0 ? 'col-span-2 aspect-[16/9]' : 'aspect-[4/3]'
          }`}
        >
          <img
            src={url}
            alt={`Attachment ${idx + 1}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken((prev) => ({ ...prev, [url]: true }))}
            className="w-full h-full object-cover"
          />
        </div>
      ))}
    </div>
  );
};

const FeedSkeleton: React.FC = () => (
  <div className="space-y-0 md:space-y-3">
    {[0, 1, 2].map((i) => (
      <div
        key={i}
        className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl p-4 space-y-3 animate-pulse"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-800" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3.5 w-36 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-3 w-52 rounded bg-slate-100 dark:bg-slate-800/70" />
          </div>
        </div>
        <div className="space-y-2">
          <div className="h-3.5 w-full rounded bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-3.5 w-5/6 rounded bg-slate-100 dark:bg-slate-800/70" />
        </div>
        <div className="h-9 border-t border-slate-100 dark:border-slate-800" />
      </div>
    ))}
  </div>
);

interface FeedPostCardProps {
  post: CrmFeedPost;
  currentUserUid: string;
  isAdmin: boolean;
  isGuest?: boolean;
  onRequireAuth?: (mode?: 'signin' | 'signup', reason?: string) => void;
  publicProfile?: CrmClientPublicProfile;
  onInspectClient: (snapshot: CrmClientPublicProfile) => void;
  onOpenReactions: (post: CrmFeedPost) => void;
  onTogglePin: (post: CrmFeedPost) => void;
  onDelete: (post: CrmFeedPost) => void;
  onShare: (post: CrmFeedPost) => void;
}

const FeedPostCard: React.FC<FeedPostCardProps> = ({
  post,
  currentUserUid,
  isAdmin,
  isGuest = false,
  onRequireAuth,
  publicProfile,
  onInspectClient,
  onOpenReactions,
  onTogglePin,
  onDelete,
  onShare,
}) => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [myReaction, setMyReaction] = useState<FeedReactionType | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<CrmFeedComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const longPressRef = useRef<number | null>(null);

  useEffect(() => {
    if (isGuest || !currentUserUid) {
      setMyReaction(null);
      return;
    }
    let active = true;
    void getUserReactionForPost(post.id, currentUserUid).then((res) => {
      if (active) setMyReaction(res);
    });
    return () => {
      active = false;
    };
  }, [post.id, currentUserUid, isGuest]);

  useEffect(() => {
    if (!commentsOpen) return;
    setCommentsLoading(true);
    const unsub = subscribePostComments(
      post.id,
      (list) => {
        setComments(list);
        setCommentsLoading(false);
      },
      () => {
        setCommentsLoading(false);
      },
    );
    return () => unsub();
  }, [commentsOpen, post.id]);

  const activeReactionMeta = useMemo(
    () => FEED_REACTIONS.find((r) => r.type === myReaction) || null,
    [myReaction],
  );

  const topReactionEmojis = useMemo(() => {
    const bd = post.reactionBreakdown || {};
    return FEED_REACTIONS.filter((r) => (bd[r.type] || 0) > 0)
      .sort((a, b) => (bd[b.type] || 0) - (bd[a.type] || 0))
      .slice(0, 3);
  }, [post.reactionBreakdown]);

  const displayClientName = publicProfile?.clientName || post.clientName || '';
  const displayProjectType =
    post.projectType || publicProfile?.runningProjectTypes?.[0] || '';
  const displayInvested =
    typeof publicProfile?.exactInvestedUsd === 'number'
      ? publicProfile.exactInvestedUsd
      : post.investedAmountUsd;
  const displayCurrency: Currency = publicProfile?.currency || 'USD';
  const displayRunningCount =
    typeof publicProfile?.runningProjectCount === 'number'
      ? publicProfile.runningProjectCount
      : post.runningProjectCount;

  const canDeletePost = !isGuest && (isAdmin || (Boolean(currentUserUid) && post.authorUid === currentUserUid));

  const handleSelectReaction = async (type: FeedReactionType) => {
    if (isGuest || !profile) {
      setPickerOpen(false);
      onRequireAuth?.('signin', 'Sign in or create a free Client account to react to posts.');
      return;
    }
    if (reacting) return;
    setPickerOpen(false);
    setReacting(true);
    const prev = myReaction;
    setMyReaction(prev === type ? null : type);
    try {
      const applied = await toggleFeedReaction(post.id, profile, type);
      setMyReaction(applied);
    } catch {
      setMyReaction(prev);
      showToast('Could not save reaction. Please try again.', 'error');
    } finally {
      setReacting(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGuest || !profile) {
      onRequireAuth?.('signin', 'Sign in or create a free Client account to comment on posts.');
      return;
    }
    if (postingComment) return;
    const text = commentText.trim();
    if (!text) return;
    setPostingComment(true);
    try {
      await addFeedComment(post, profile, text);
      setCommentText('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not post comment.', 'error');
    } finally {
      setPostingComment(false);
    }
  };

  const handleRemoveComment = async (commentId: string) => {
    try {
      await deleteFeedComment(post.id, commentId);
    } catch {
      showToast('Could not delete comment.', 'error');
    }
  };

  const handleClientClick = () => {
    if (publicProfile) {
      onInspectClient(publicProfile);
      return;
    }
    if (post.clientName) {
      onInspectClient({
        clientId: post.clientId || post.id,
        clientName: post.clientName,
        runningProjectCount: displayRunningCount || 0,
        runningProjectTypes: displayProjectType ? [displayProjectType] : [],
        runningProjectTitles: [],
        exactInvestedUsd: displayInvested || 0,
        currency: 'USD',
        updatedAt: post.updatedAt,
      });
    }
  };

  return (
    <article className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-3.5 pb-2 flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <FeedAvatar
            name={post.authorName}
            photoUrl={post.authorPhotoUrl}
            tone={post.authorRole === 'Agency' ? 'agency' : 'client'}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap leading-snug">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {post.authorName}
              </span>
              {post.pinned && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent">
                  <Pin className="w-3 h-3" />
                  Pinned
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
              <span>{post.authorRole}</span>
              <span className="mx-1">·</span>
              <span className="font-medium text-slate-600 dark:text-slate-300">{post.groupLabel}</span>
              <span className="mx-1">·</span>
              <span className="tabular-nums">{formatRelativeTime(post.createdAt)}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => onTogglePin(post)}
              aria-label={post.pinned ? 'Unpin post' : 'Pin post'}
              title={post.pinned ? 'Unpin post' : 'Pin post'}
              className={`min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors ${
                post.pinned
                  ? 'text-accent bg-accent-soft'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Pin className="w-4 h-4" />
            </button>
          )}
          {canDeletePost && (
            <button
              type="button"
              onClick={() => onDelete(post)}
              aria-label="Delete post"
              title="Delete post"
              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Strictly non-PII public client snapshot line */}
      {(displayClientName || displayProjectType || typeof displayInvested === 'number') && (
        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={handleClientClick}
            className="text-left text-xs text-slate-600 dark:text-slate-300 hover:text-accent transition-colors leading-relaxed tabular-nums"
          >
            {displayClientName && (
              <span className="font-semibold text-slate-800 dark:text-slate-200 underline-offset-2 hover:underline">
                {displayClientName}
              </span>
            )}
            {displayProjectType && (
              <>
                {displayClientName && <span className="mx-1.5 text-slate-400">·</span>}
                <span>{displayProjectType}</span>
              </>
            )}
            {typeof displayRunningCount === 'number' && displayRunningCount > 0 && (
              <>
                <span className="mx-1.5 text-slate-400">·</span>
                <span>
                  {displayRunningCount} running {displayRunningCount === 1 ? 'project' : 'projects'}
                </span>
              </>
            )}
            {typeof displayInvested === 'number' && displayInvested > 0 && (
              <>
                <span className="mx-1.5 text-slate-400">·</span>
                <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
                  {formatMoney(displayInvested, displayCurrency)} invested
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Body */}
      <div className="px-4 pb-3">
        <p className="text-[14px] leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-line break-words">
          {post.body}
        </p>
      </div>

      {/* Images */}
      {post.imageUrls && post.imageUrls.length > 0 && (
        <div className="pb-1">
          <PostImageGrid urls={post.imageUrls} />
        </div>
      )}

      {/* Quiet Counts Summary */}
      {(post.reactionCount > 0 || post.commentCount > 0) && (
        <div className="px-4 py-2 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <button
            type="button"
            onClick={() => onOpenReactions(post)}
            disabled={post.reactionCount <= 0}
            className="inline-flex items-center gap-1.5 hover:underline disabled:no-underline"
          >
            {topReactionEmojis.length > 0 && (
              <span className="inline-flex -space-x-1" aria-hidden="true">
                {topReactionEmojis.map((r) => (
                  <span
                    key={r.type}
                    className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 ring-1 ring-white dark:ring-slate-900 flex items-center justify-center text-[11px]"
                  >
                    {r.emoji}
                  </span>
                ))}
              </span>
            )}
            <span>
              {post.reactionCount > 0
                ? `${post.reactionCount} ${post.reactionCount === 1 ? 'reaction' : 'reactions'}`
                : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCommentsOpen((v) => !v)}
            className="hover:underline"
          >
            {post.commentCount > 0
              ? `${post.commentCount} ${post.commentCount === 1 ? 'comment' : 'comments'}`
              : ''}
          </button>
        </div>
      )}

      {/* Inline Reaction Picker Bar */}
      {pickerOpen && (
        <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-around gap-1">
          {FEED_REACTIONS.map((r) => (
            <button
              key={r.type}
              type="button"
              onClick={() => void handleSelectReaction(r.type)}
              className={`min-h-[44px] px-2.5 rounded-lg flex items-center gap-1 text-xs font-medium transition-colors ${
                myReaction === r.type
                  ? 'bg-white dark:bg-slate-800 shadow-2xs ring-1 ring-slate-200 dark:ring-slate-700'
                  : 'hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <span className="text-lg leading-none">{r.emoji}</span>
              <span className="hidden sm:inline text-slate-700 dark:text-slate-200">{r.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPickerOpen(false)}
            aria-label="Close reactions"
            className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 3-button Facebook Action Bar */}
      <div className="mx-3 border-t border-slate-100 dark:border-slate-800 py-1 grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => void handleSelectReaction(myReaction || 'like')}
          onContextMenu={(e) => {
            e.preventDefault();
            setPickerOpen((v) => !v);
          }}
          onTouchStart={() => {
            longPressRef.current = window.setTimeout(() => setPickerOpen(true), 420);
          }}
          onTouchEnd={() => {
            if (longPressRef.current) window.clearTimeout(longPressRef.current);
          }}
          onTouchMove={() => {
            if (longPressRef.current) window.clearTimeout(longPressRef.current);
          }}
          className={`min-h-[44px] rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors ${
            activeReactionMeta
              ? `${activeReactionMeta.colorClass} bg-slate-50 dark:bg-slate-800/70`
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          {activeReactionMeta ? (
            <span className="text-base leading-none">{activeReactionMeta.emoji}</span>
          ) : (
            <ThumbsUp className="w-4 h-4" />
          )}
          <span>{activeReactionMeta ? activeReactionMeta.label : 'Like'}</span>
        </button>

        <button
          type="button"
          onClick={() => setCommentsOpen((v) => !v)}
          className={`min-h-[44px] rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors ${
            commentsOpen
              ? 'text-accent bg-accent-soft/60'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <MessageCircle className="w-4 h-4" />
          <span>Comment</span>
        </button>

        <button
          type="button"
          onClick={() => onShare(post)}
          className="min-h-[44px] rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
        >
          <Share2 className="w-4 h-4" />
          <span>Share</span>
        </button>
      </div>

      {/* Subtle React trigger on desktop for all 5 emotions */}
      {!pickerOpen && (
        <div className="px-4 pb-1.5 flex items-center justify-start">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
          >
            Choose reaction
          </button>
        </div>
      )}

      {/* Real-time Comments Section */}
      {commentsOpen && (
        <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 space-y-3">
          {commentsLoading ? (
            <p className="text-xs text-slate-500">Loading comments...</p>
          ) : comments.length === 0 ? (
            <p className="text-xs text-slate-500">No comments yet. Start the conversation.</p>
          ) : (
            <div className="space-y-2.5">
              {comments.map((c) => {
                const canDel = isAdmin || c.authorUid === currentUserUid;
                return (
                  <div key={c.id} className="flex items-start gap-2">
                    <FeedAvatar
                      name={c.authorName}
                      photoUrl={c.authorPhotoUrl}
                      size="sm"
                      tone={c.authorRole === 'Agency' ? 'agency' : 'client'}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="bg-slate-100 dark:bg-slate-800/90 rounded-2xl px-3.5 py-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {c.authorName}
                          <span className="ml-1.5 font-normal text-[11px] text-slate-500 dark:text-slate-400">
                            {c.authorRole}
                          </span>
                        </p>
                        <p className="text-[13px] text-slate-800 dark:text-slate-200 whitespace-pre-line break-words mt-0.5 leading-snug">
                          {c.body}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 px-2 pt-0.5 text-[11px] text-slate-400 tabular-nums">
                        <span>{formatRelativeTime(c.createdAt)}</span>
                        {canDel && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveComment(c.id)}
                            className="hover:text-rose-600 transition-colors"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {isGuest ? (
            <button
              type="button"
              onClick={() => onRequireAuth?.('signin', 'Sign in or create a free Client account to write a comment.')}
              className="w-full min-h-[40px] px-4 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-left text-xs text-slate-500 dark:text-slate-400 hover:border-accent transition-colors"
            >
              Sign in to write a comment...
            </button>
          ) : (
            <form onSubmit={handleSubmitComment} className="flex items-center gap-2 pt-1">
              <FeedAvatar
                name={profile?.displayName || profile?.email || 'Me'}
                photoUrl={profile?.photoURL}
                size="sm"
                tone={profile && isStaffRole(profile.role) ? 'agency' : 'client'}
              />
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                maxLength={1500}
                placeholder="Write a comment..."
                className="flex-1 min-w-0 h-10 px-3.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={!commentText.trim() || postingComment}
                aria-label="Send comment"
                className="min-w-[40px] min-h-[40px] rounded-full bg-accent hover:bg-accent-hover disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      )}
    </article>
  );
};

export const FeedPage: React.FC<FeedPageProps> = ({
  onNavigate,
  isGuest = false,
  onRequireAuth,
}) => {
  const { profile } = useAuth();
  const { config } = useSiteConfig();
  const { showToast } = useToast();

  const guestMode = isGuest || !profile;
  const isStaff = !guestMode && profile ? isStaffRole(profile.role) : false;
  const isAdmin = !guestMode && profile ? isOwnerOrAdminRole(profile.role) : false;

  const visibleGroups = useMemo<FeedGroupConfig[]>(() => {
    const raw = Array.isArray(config.feedGroups) && config.feedGroups.length > 0
      ? config.feedGroups
      : DEFAULT_FEED_GROUPS;
    const active = raw
      .filter((g) => g.id === 'all' || g.visible !== false)
      .sort((a, b) => {
        if (a.id === 'all') return -1;
        if (b.id === 'all') return 1;
        return (a.order ?? 0) - (b.order ?? 0);
      });
    return active.length > 0 ? active : DEFAULT_FEED_GROUPS;
  }, [config.feedGroups]);

  const postableGroups = useMemo(
    () => visibleGroups.filter((g) => g.id !== 'all'),
    [visibleGroups],
  );

  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [searchMode, setSearchMode] = useState(false);
  const [searchText, setSearchText] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [posts, setPosts] = useState<CrmFeedPost[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [feedError, setFeedError] = useState('');

  const [clientProfiles, setClientProfiles] = useState<CrmClientPublicProfile[]>([]);
  const [inspectedClient, setInspectedClient] = useState<CrmClientPublicProfile | null>(null);
  const [momentumSheetOpen, setMomentumSheetOpen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);

  useEffect(() => {
    const onGoHome = () => {
      setSelectedGroupId('all');
      setSearchText('');
      setSearchMode(false);
    };
    window.addEventListener('iclient:go-feed-home', onGoHome);
    return () => window.removeEventListener('iclient:go-feed-home', onGoHome);
  }, []);

  // Reactions modal
  const [reactionsModalPost, setReactionsModalPost] = useState<CrmFeedPost | null>(null);
  const [reactionsList, setReactionsList] = useState<CrmFeedReaction[]>([]);
  const [reactionsLoading, setReactionsLoading] = useState(false);

  // Composer modal
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftGroupId, setDraftGroupId] = useState<string>('updates');
  const [draftBody, setDraftBody] = useState('');
  const [draftProjectType, setDraftProjectType] = useState('');
  const [draftImageInput, setDraftImageInput] = useState('');
  const [draftImageUrls, setDraftImageUrls] = useState<string[]>([]);
  const [draftClientId, setDraftClientId] = useState('');
  const [draftPinned, setDraftPinned] = useState(false);
  const [submittingPost, setSubmittingPost] = useState(false);

  // Ensure selected group remains valid when admin updates groups
  useEffect(() => {
    if (!visibleGroups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId('all');
    }
    if (postableGroups.length > 0 && !postableGroups.some((g) => g.id === draftGroupId)) {
      setDraftGroupId(postableGroups[0].id);
    }
  }, [visibleGroups, postableGroups, selectedGroupId, draftGroupId]);

  useEffect(() => {
    if (searchMode) {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [searchMode]);

  useEffect(() => {
    if (guestMode || !profile) return;
    void syncClientPublicMomentumSnapshots(profile);
  }, [profile, guestMode]);

  useEffect(() => {
    setLoadingPosts(true);
    setFeedError('');
    const unsubPosts = subscribeFeedPosts(
      (list) => {
        setPosts(list);
        setLoadingPosts(false);
      },
      (err) => {
        console.error('Feed load error:', err);
        setFeedError('Could not load community feed right now.');
        setLoadingPosts(false);
      },
    );
    const unsubClients = subscribeClientPublicProfiles(
      (list) => setClientProfiles(list),
      () => {},
    );
    return () => {
      unsubPosts();
      unsubClients();
    };
  }, []);

  const clientProfileMap = useMemo(() => {
    const map = new Map<string, CrmClientPublicProfile>();
    clientProfiles.forEach((cp) => map.set(cp.clientId, cp));
    return map;
  }, [clientProfiles]);

  const ownClientSnapshot = useMemo<CrmClientPublicProfile | null>(() => {
    if (!profile || isStaff) return null;
    const ids = getEffectiveClientIds(profile);
    for (const id of ids) {
      const match = clientProfileMap.get(id);
      if (match) return match;
    }
    return {
      clientId: ids[0] || `cli_${profile.uid}`,
      clientName: profile.companyName || profile.displayName || 'Client',
      runningProjectCount: 0,
      runningProjectTypes: [],
      runningProjectTitles: [],
      exactInvestedUsd: 0,
      currency: 'USD',
      updatedAt: null,
    };
  }, [profile, isStaff, clientProfileMap]);

  const filteredPosts = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return posts.filter((p) => {
      if (selectedGroupId !== 'all' && p.groupId !== selectedGroupId) return false;
      if (!q) return true;
      return (
        (p.body || '').toLowerCase().includes(q) ||
        (p.authorName || '').toLowerCase().includes(q) ||
        (p.clientName || '').toLowerCase().includes(q) ||
        (p.groupLabel || '').toLowerCase().includes(q) ||
        (p.projectType || '').toLowerCase().includes(q)
      );
    });
  }, [posts, selectedGroupId, searchText]);

  const openComposer = () => {
    if (guestMode) {
      onRequireAuth?.('signup', 'Sign in or create a free Client account to publish posts in the feed.');
      return;
    }
    if (selectedGroupId !== 'all') {
      setDraftGroupId(selectedGroupId);
    } else if (postableGroups[0]) {
      setDraftGroupId(postableGroups[0].id);
    }
    setComposerOpen(true);
  };

  const handleAddImageUrl = () => {
    const raw = draftImageInput.trim();
    if (!raw) return;
    if (draftImageUrls.length >= 3) {
      showToast('You can attach up to 3 images per post.', 'info');
      return;
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:') {
        showToast('Please paste an HTTPS image link.', 'error');
        return;
      }
      setDraftImageUrls((prev) => [...prev, parsed.toString()]);
      setDraftImageInput('');
    } catch {
      showToast('Enter a valid HTTPS image URL.', 'error');
    }
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || submittingPost) return;
    if (!draftBody.trim()) {
      showToast('Write an update before posting.', 'error');
      return;
    }
    const chosenGroup = postableGroups.find((g) => g.id === draftGroupId) || {
      id: 'updates',
      label: 'Updates',
    };
    const attachedSnapshot = isStaff
      ? draftClientId
        ? clientProfileMap.get(draftClientId) || null
        : null
      : ownClientSnapshot;

    setSubmittingPost(true);
    try {
      await createFeedPost({
        profile,
        groupId: chosenGroup.id,
        groupLabel: chosenGroup.label,
        body: draftBody,
        imageUrls: draftImageUrls,
        projectType: draftProjectType.trim() || undefined,
        clientSnapshot: attachedSnapshot,
        pinned: isStaff && draftPinned,
      });
      setDraftBody('');
      setDraftProjectType('');
      setDraftImageInput('');
      setDraftImageUrls([]);
      setDraftClientId('');
      setDraftPinned(false);
      setComposerOpen(false);
      showToast('Posted to the community feed.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not publish post.', 'error');
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleOpenReactions = async (post: CrmFeedPost) => {
    setReactionsModalPost(post);
    setReactionsLoading(true);
    setReactionsList([]);
    try {
      const list = await listPostReactions(post.id);
      setReactionsList(list);
    } catch {
      showToast('Could not load reactions.', 'error');
    } finally {
      setReactionsLoading(false);
    }
  };

  const handleTogglePin = async (post: CrmFeedPost) => {
    try {
      await togglePinFeedPost(post.id, !post.pinned);
      showToast(post.pinned ? 'Post unpinned.' : 'Post pinned to top.', 'success');
    } catch {
      showToast('Could not update pin state.', 'error');
    }
  };

  const handleDeletePost = async (post: CrmFeedPost) => {
    try {
      await deleteFeedPost(post.id);
      showToast('Post deleted.', 'success');
    } catch {
      showToast('Could not delete post.', 'error');
    }
  };

  const handleSharePost = async (post: CrmFeedPost) => {
    const url = `${window.location.origin}${window.location.pathname}#/feed`;
    const snippet = `${post.authorName} in ${post.groupLabel}: ${post.body.slice(0, 120)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${post.authorName} · IGDMA Feed`, text: snippet, url });
        return;
      }
      await navigator.clipboard?.writeText(url);
      showToast('Feed link copied.', 'success');
    } catch {
      // user cancelled native share sheet
    }
  };

  const closeSearch = () => {
    setSearchText('');
    setSearchMode(false);
  };

  const totalInvested = useMemo(
    () => clientProfiles.reduce((sum, c) => sum + (Number(c.exactInvestedUsd) || 0), 0),
    [clientProfiles],
  );
  const totalRunningProjects = useMemo(
    () => clientProfiles.reduce((sum, c) => sum + (Number(c.runningProjectCount) || 0), 0),
    [clientProfiles],
  );

  return (
    <div className="space-y-0 md:space-y-4">
      {/* Sticky Horizontal Group Tabs Bar with Right-Side Full-Width Search Takeover */}
      <div className="sticky top-[52px] md:top-14 z-20 mx-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl overflow-hidden">
        {searchMode ? (
          <div className="flex items-center gap-2 px-3 h-12">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') closeSearch();
              }}
              placeholder="Search posts, clients, authors, project types..."
              aria-label="Search community feed"
              className="flex-1 min-w-0 h-10 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 px-2 min-h-[36px]"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={closeSearch}
              aria-label="Close feed search"
              className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center h-12">
            <div className="flex-1 min-w-0 flex items-center gap-1 px-2 overflow-x-auto no-scrollbar">
              {visibleGroups.map((group) => {
                const active = selectedGroupId === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setSelectedGroupId(group.id)}
                    className={`shrink-0 whitespace-nowrap min-h-[36px] px-3.5 rounded-full text-[13px] font-medium transition-colors ${
                      active
                        ? 'bg-slate-900 dark:bg-sky-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {group.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setSearchMode(true)}
              aria-label="Search feed"
              title="Search feed"
              className="shrink-0 min-w-[48px] h-12 border-l border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          </div>
        )}
      </div>

      {/* Main Layout: Center Facebook Stream + Right Public Client Momentum Rail */}
      <div className="flex flex-col lg:flex-row lg:items-start gap-0 lg:gap-5">
        {/* Feed Column */}
        <div className="flex-1 min-w-0 max-w-[700px] lg:mx-auto space-y-0 md:space-y-3 mx-0">
          {/* Compact Composer Card */}
          <div className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl px-4 py-3 flex items-center gap-3">
            {!guestMode ? (
              <button
                type="button"
                onClick={() => setPhotoMenuOpen(true)}
                aria-label="See, upload, or edit profile picture"
                className="shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <FeedAvatar
                  name={profile?.displayName || profile?.email || 'Member'}
                  photoUrl={profile?.photoURL}
                  tone={isStaff ? 'agency' : 'client'}
                />
              </button>
            ) : (
              <FeedAvatar
                name={profile?.displayName || profile?.email || 'Member'}
                photoUrl={profile?.photoURL}
                tone={isStaff ? 'agency' : 'client'}
              />
            )}
            <button
              type="button"
              onClick={openComposer}
              className="flex-1 min-w-0 min-h-[44px] px-4 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 text-left text-sm text-slate-500 dark:text-slate-400 truncate transition-colors"
            >
              What&apos;s happening with your project?
            </button>
            <button
              type="button"
              onClick={openComposer}
              aria-label="Create post"
              className="min-w-[44px] min-h-[44px] rounded-full bg-accent hover:bg-accent-hover text-white flex items-center justify-center shrink-0 transition-colors"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>

          {/* Mobile/Tablet Quick Public Client Momentum Bar */}
          {clientProfiles.length > 0 && (
            <button
              type="button"
              onClick={() => setMomentumSheetOpen(true)}
              className="lg:hidden w-full bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-left"
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <p className="text-xs text-slate-700 dark:text-slate-200 truncate tabular-nums">
                  <span className="font-semibold">Active Client Momentum</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span>{clientProfiles.length} clients</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {formatMoney(totalInvested)}
                  </span>
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          )}

          {/* Error state */}
          {feedError && (
            <div className="bg-rose-50 dark:bg-rose-950/40 border-b md:border border-rose-200 dark:border-rose-800 md:rounded-xl px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
              {feedError}
            </div>
          )}

          {/* Posts */}
          {loadingPosts ? (
            <FeedSkeleton />
          ) : filteredPosts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl px-6 py-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
                <MessageCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {searchText.trim()
                    ? 'No matching posts'
                    : selectedGroupId === 'all'
                      ? 'Welcome to the Community Feed'
                      : `No updates in ${visibleGroups.find((g) => g.id === selectedGroupId)?.label || 'this group'} yet`}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                  {searchText.trim()
                    ? 'Try another keyword or clear your search to view all updates.'
                    : 'Share a project win, milestone, or question with clients and the agency team.'}
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={searchText.trim() ? closeSearch : openComposer}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
                >
                  {searchText.trim() ? 'Clear Search' : 'Create First Post'}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-0 md:space-y-3">
              {filteredPosts.map((post) => (
                <FeedPostCard
                  key={post.id}
                  post={post}
                  currentUserUid={profile?.uid || ''}
                  isAdmin={isAdmin}
                  isGuest={guestMode}
                  onRequireAuth={onRequireAuth}
                  publicProfile={post.clientId ? clientProfileMap.get(post.clientId) : undefined}
                  onInspectClient={(snap) => setInspectedClient(snap)}
                  onOpenReactions={(p) => void handleOpenReactions(p)}
                  onTogglePin={(p) => void handleTogglePin(p)}
                  onDelete={(p) => void handleDeletePost(p)}
                  onShare={(p) => void handleSharePost(p)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Desktop Right Rail: Public Client Momentum + Quick Navigation */}
        <aside className="hidden lg:block w-[310px] shrink-0 space-y-4 sticky top-[76px]">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Client Momentum
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {totalRunningProjects} running · {formatMoney(totalInvested)} invested
                </p>
              </div>
              <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>

            {clientProfiles.length === 0 ? (
              <p className="px-4 py-6 text-xs text-slate-500 text-center">
                Client project snapshots appear here once projects are active.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[380px] overflow-y-auto">
                {clientProfiles.map((cp) => (
                  <button
                    key={cp.clientId}
                    type="button"
                    onClick={() => setInspectedClient(cp)}
                    className="w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {cp.clientName}
                      </p>
                      <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                        {formatMoney(cp.exactInvestedUsd, cp.currency)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                      {cp.runningProjectCount} running
                      {cp.runningProjectTypes.length > 0
                        ? ` · ${cp.runningProjectTypes.slice(0, 2).join(', ')}`
                        : ''}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 space-y-1">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <LayoutDashboard className="w-4 h-4 text-slate-400" />
              <span>Open Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <FolderKanban className="w-4 h-4 text-slate-400" />
              <span>View Projects</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('admin', 'feed_groups')}
                className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-medium text-accent hover:bg-accent-soft transition-colors"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>Manage Feed Groups</span>
              </button>
            )}
          </div>
        </aside>
      </div>

      {/* Create Post Modal */}
      <Modal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        title="Create Feed Post"
        description="Visible to all clients and the agency team. Private contact & billing files stay hidden."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="min-h-[40px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="feed-composer-form"
              disabled={submittingPost || !draftBody.trim()}
              className="min-h-[40px] px-5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold transition-colors"
            >
              {submittingPost ? 'Publishing...' : 'Publish Post'}
            </button>
          </>
        }
      >
        <form id="feed-composer-form" onSubmit={handlePublishPost} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Group
              </label>
              <select
                value={draftGroupId}
                onChange={(e) => setDraftGroupId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {postableGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Project Type (optional)
              </label>
              <input
                type="text"
                value={draftProjectType}
                onChange={(e) => setDraftProjectType(e.target.value)}
                maxLength={120}
                placeholder="e.g. Local SEO, Meta Ads"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Update
            </label>
            <textarea
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              maxLength={3000}
              rows={4}
              required
              placeholder="Share progress, milestones, results, or feedback..."
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 resize-none focus:outline-none focus:border-accent"
            />
          </div>

          {isStaff ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Attach Public Client Snapshot (optional)
                </label>
                <select
                  value={draftClientId}
                  onChange={(e) => setDraftClientId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="">Agency update (no client attached)</option>
                  {clientProfiles.map((cp) => (
                    <option key={cp.clientId} value={cp.clientId}>
                      {cp.clientName} · {cp.runningProjectCount} running ·{' '}
                      {formatMoney(cp.exactInvestedUsd, cp.currency)}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftPinned}
                  onChange={(e) => setDraftPinned(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                Pin this announcement to the top of the feed
              </label>
            </div>
          ) : (
            ownClientSnapshot && (
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums border-t border-slate-100 dark:border-slate-800 pt-3">
                Public card shown with your post:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {ownClientSnapshot.clientName}
                </strong>
                {ownClientSnapshot.runningProjectTypes.length > 0
                  ? ` · ${ownClientSnapshot.runningProjectTypes[0]}`
                  : ''}
                {ownClientSnapshot.exactInvestedUsd > 0
                  ? ` · ${formatMoney(ownClientSnapshot.exactInvestedUsd, ownClientSnapshot.currency)} invested`
                  : ''}
              </p>
            )
          )}

          {/* Optional HTTPS image URLs */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Image Links (optional, up to 3 HTTPS URLs)
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={draftImageInput}
                onChange={(e) => setDraftImageInput(e.target.value)}
                placeholder="https://example.com/screenshot.png"
                className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleAddImageUrl}
                className="px-3 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            {draftImageUrls.length > 0 && (
              <div className="space-y-1.5">
                {draftImageUrls.map((url) => (
                  <div
                    key={url}
                    className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300"
                  >
                    <span className="truncate font-mono">{url}</span>
                    <button
                      type="button"
                      onClick={() => setDraftImageUrls((prev) => prev.filter((u) => u !== url))}
                      className="text-rose-600 hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </form>
      </Modal>

      {/* Public Client Momentum Profile Modal (Strict Non-PII) */}
      <Modal
        open={Boolean(inspectedClient)}
        onClose={() => setInspectedClient(null)}
        title={inspectedClient?.clientName || 'Client Profile'}
        description="Public project summary shared with community members"
        size="sm"
      >
        {inspectedClient && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Total Invested
                </p>
                <p className="text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {formatMoney(inspectedClient.exactInvestedUsd, inspectedClient.currency)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Running Projects
                </p>
                <p className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {inspectedClient.runningProjectCount}
                </p>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Running Project Types
              </p>
              {inspectedClient.runningProjectTypes.length > 0 ? (
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {inspectedClient.runningProjectTypes.join(' · ')}
                </p>
              ) : (
                <p className="text-xs text-slate-500">No active project categories listed yet.</p>
              )}
            </div>

            {inspectedClient.runningProjectTitles.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Active Workstreams
                </p>
                <ul className="space-y-1.5">
                  {inspectedClient.runningProjectTitles.map((title) => (
                    <li
                      key={title}
                      className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"
                    >
                      <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{title}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Mobile Client Momentum Sheet */}
      <Modal
        open={momentumSheetOpen}
        onClose={() => setMomentumSheetOpen(false)}
        title="Client Momentum"
        description={`${totalRunningProjects} running projects · ${formatMoney(totalInvested)} total invested`}
        size="sm"
      >
        <div className="divide-y divide-slate-100 dark:divide-slate-800 -mx-5">
          {clientProfiles.map((cp) => (
            <button
              key={cp.clientId}
              type="button"
              onClick={() => {
                setMomentumSheetOpen(false);
                setInspectedClient(cp);
              }}
              className="w-full px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                  {cp.clientName}
                </span>
                <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                  {formatMoney(cp.exactInvestedUsd, cp.currency)}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {cp.runningProjectCount} running
                {cp.runningProjectTypes.length > 0 ? ` · ${cp.runningProjectTypes.join(', ')}` : ''}
              </p>
            </button>
          ))}
        </div>
      </Modal>

      {/* Reactions Roster Modal (Shows Every Reactor's Real Name) */}
      <Modal
        open={Boolean(reactionsModalPost)}
        onClose={() => setReactionsModalPost(null)}
        title="Reactions"
        description={
          reactionsModalPost
            ? `${reactionsModalPost.reactionCount} ${reactionsModalPost.reactionCount === 1 ? 'person reacted' : 'people reacted'}`
            : undefined
        }
        size="sm"
      >
        {reactionsLoading ? (
          <p className="text-xs text-slate-500 py-4 text-center">Loading reactions...</p>
        ) : reactionsList.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">No reactions yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 -mx-5">
            {reactionsList.map((r) => {
              const meta = FEED_REACTIONS.find((x) => x.type === r.type) || FEED_REACTIONS[0];
              return (
                <div key={r.uid} className="px-5 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FeedAvatar
                      name={r.displayName}
                      size="sm"
                      tone={r.role === 'Agency' ? 'agency' : 'client'}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {r.displayName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{r.role}</p>
                    </div>
                  </div>
                  <span className="text-sm shrink-0" title={meta.label}>
                    {meta.emoji} <span className="text-xs text-slate-500">{meta.label}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <ProfilePhotoActionModal
        open={photoMenuOpen}
        onClose={() => setPhotoMenuOpen(false)}
        onEditProfile={() => onNavigate('settings')}
      />
    </div>
  );
};
