import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  Archive,
  ArrowLeft,
  Bell,
  Bot,
  Briefcase,
  Check,
  ChevronRight,
  ExternalLink,
  FolderKanban,
  Hash,
  Heart,
  ImagePlus,
  LayoutDashboard,
  Lightbulb,
  MessageCircle,
  Pin,
  Plus,
  Search,
  Send,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import { useToast } from '../components/ui/Toast';
import { Modal } from '../components/ui/Modal';
import { ProfilePhotoActionModal } from '../components/profile/ProfilePhotoActionModal';
import { AiFeedControlsPanel } from '../components/feed/AiFeedControlsPanel';
import { AiFeedChatbox } from '../components/feed/AiFeedChatbox';
import {
  addFeedComment,
  createFeedPost,
  deleteFeedComment,
  deleteFeedPost,
  FEED_PAGE_SIZE,
  FEED_REACTIONS,
  fetchNextFeedPostsPage,
  getUserReactionForPost,
  isStaffRole,
  listAgencyStaffProfiles,
  listPostReactions,
  sanitizeCitationUrl,
  shareFeedPostToIChat,
  subscribeAiFeedConfig,
  subscribeClientPublicProfiles,
  subscribeFeedPosts,
  subscribePostComments,
  syncClientPublicMomentumSnapshots,
  toggleFeedLike,
  toggleFeedReaction,
  togglePinFeedPost,
  updateFeedPostStatus,
} from '../services/feedService';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from '../services/notificationService';
import { getDocumentById } from '../services/firestoreService';
import { APP_REFRESH_EVENT } from '../components/ui/PullToRefresh';
import { getEffectiveClientIds } from '../utils/clientScope';
import { useUrlQueryState } from '../utils/urlQuery';
import {
  DEFAULT_AI_FEED_CONFIG,
  DEFAULT_FEED_GROUPS,
  FEED_CATEGORIES,
  isOwnerOrAdminRole,
  type AiFeedChatDraft,
  type AiFeedConfig,
  type AppTab,
  type CrmClientPublicProfile,
  type CrmFeedComment,
  type CrmFeedReaction,
  type CrmStaffPublic,
  type Currency,
  type FeedCategory,
  type FeedGroupConfig,
  type FeedPost,
  type FeedReactionType,
} from '../types/crm';

export type FeedPrimaryTab = 'all' | 'trends' | 'tips' | 'drafts' | 'ai_chat' | 'ai_controls';

interface FeedPageProps {
  onNavigate: (tab: AppTab, subPage?: string) => void;
  initialTab?: FeedPrimaryTab;
  onTabChange?: (tab: FeedPrimaryTab) => void;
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

function formatRelativeTime(ts: FeedPost['createdAt'] | CrmFeedComment['createdAt']): string {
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
  tone?: 'agency' | 'client' | 'ai';
}> = ({ name, photoUrl, size = 'md', tone = 'client' }) => {
  const [failed, setFailed] = useState(false);
  const dim = size === 'sm' ? 'w-8 h-8 text-[11px]' : 'w-10 h-10 text-xs';
  const bg =
    tone === 'ai'
      ? 'bg-indigo-600 text-white'
      : tone === 'agency'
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

  if (tone === 'ai') {
    return (
      <div
        className={`${dim} rounded-full shrink-0 flex items-center justify-center ${bg}`}
        aria-hidden="true"
      >
        <Sparkles className={size === 'sm' ? 'w-4 h-4' : 'w-4 h-4'} />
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
    <div className="grid gap-0.5 bg-slate-200 dark:bg-slate-800 grid-cols-2">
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
  <div className="space-y-3" aria-busy="true" aria-label="Loading community feed">
    {[0, 1, 2].map((i) => (
      <div
        key={i}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5 shadow-2xs"
      >
        {/* Header: Avatar + Author & Timestamp */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full fb-shimmer shrink-0" />
            <div className="space-y-1.5 min-w-0">
              <div className="h-3.5 w-32 sm:w-40 rounded-md fb-shimmer" />
              <div className="h-2.5 w-44 sm:w-52 rounded-md fb-shimmer" />
            </div>
          </div>
          <div className="w-6 h-6 rounded-md fb-shimmer shrink-0" />
        </div>

        {/* Headline & Body Copy */}
        <div className="space-y-2">
          <div className="h-4 w-4/5 rounded-md fb-shimmer" />
          <div className="h-3 w-full rounded-md fb-shimmer" />
          <div className="h-3 w-11/12 rounded-md fb-shimmer" />
          <div className="h-3 w-2/3 rounded-md fb-shimmer" />
        </div>

        {/* Media / Insight Frame on primary cards */}
        {i !== 1 && (
          <div className="h-44 sm:h-52 w-full rounded-xl fb-shimmer" />
        )}

        {/* Takeaway Strip */}
        <div className="h-9 w-full rounded-lg fb-shimmer" />

        {/* 3-Column Facebook Action Bar */}
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-3">
          <div className="h-7 rounded-lg fb-shimmer mx-auto w-20" />
          <div className="h-7 rounded-lg fb-shimmer mx-auto w-20" />
          <div className="h-7 rounded-lg fb-shimmer mx-auto w-20" />
        </div>
      </div>
    ))}
  </div>
);

interface FeedPostCardProps {
  post: FeedPost;
  currentUserUid: string;
  isAdmin: boolean;
  isStaff: boolean;
  isGuest?: boolean;
  onRequireAuth?: (mode?: 'signin' | 'signup', reason?: string) => void;
  publicProfile?: CrmClientPublicProfile;
  onInspectClient: (snapshot: CrmClientPublicProfile) => void;
  onOpenReactions: (post: FeedPost) => void;
  onTogglePin: (post: FeedPost) => void;
  onPublishDraft: (post: FeedPost) => void;
  onArchivePost: (post: FeedPost) => void;
  onDelete: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onOpenShareToIChat: (post: FeedPost) => void;
}

const FeedPostCard: React.FC<FeedPostCardProps> = ({
  post,
  currentUserUid,
  isAdmin,
  isStaff,
  isGuest = false,
  onRequireAuth,
  publicProfile,
  onInspectClient,
  onOpenReactions,
  onTogglePin,
  onPublishDraft,
  onArchivePost,
  onDelete,
  onShare,
  onOpenShareToIChat,
}) => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [myReaction, setMyReaction] = useState<FeedReactionType | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [liking, setLiking] = useState(false);
  const [expandedBody, setExpandedBody] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<CrmFeedComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const longPressRef = useRef<number | null>(null);

  const isLikedByMe = Boolean(
    currentUserUid && Array.isArray(post.likedBy) && post.likedBy.includes(currentUserUid),
  );
  const likesCount =
    typeof post.likesCount === 'number'
      ? post.likesCount
      : Array.isArray(post.likedBy)
        ? post.likedBy.length
        : 0;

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

  const canDeletePost =
    !isGuest && (isAdmin || (Boolean(currentUserUid) && post.authorUid === currentUserUid));
  const postStatus = post.status || 'Published';
  const categoryLabel = post.category || post.groupLabel;

  const safeSources = useMemo(() => {
    if (!Array.isArray(post.sources)) return [];
    return post.sources
      .map((s) => {
        const cleanUrl = sanitizeCitationUrl(s?.url || '');
        if (!cleanUrl) return null;
        return { title: s.title || cleanUrl, url: cleanUrl };
      })
      .filter((s): s is { title: string; url: string } => Boolean(s));
  }, [post.sources]);

  const handleToggleLike = async () => {
    if (isGuest || !profile) {
      onRequireAuth?.('signin', 'Sign in or create a free Client account to like posts.');
      return;
    }
    if (liking) return;
    setLiking(true);
    try {
      await toggleFeedLike(post.id, profile.uid);
    } catch {
      showToast('Could not update like. Please try again.', 'error');
    } finally {
      setLiking(false);
    }
  };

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

  const isLongBody = (post.body || '').length > 420 && !expandedBody;
  const renderedBody = isLongBody ? `${post.body.slice(0, 420).trimEnd()}...` : post.body;

  return (
    <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-3.5 pb-2 flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <FeedAvatar
            name={post.authorName}
            photoUrl={post.authorPhotoUrl}
            tone={post.isAiGenerated ? 'ai' : post.authorRole === 'Agency' ? 'agency' : 'client'}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap leading-snug">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {post.authorName}
              </span>
              {post.isAiGenerated ? (
                <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                  <Sparkles className="w-3 h-3" />
                  AI Researched
                </span>
              ) : (
                <span className="rounded-md px-1.5 py-0.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {post.authorRole}
                </span>
              )}
              {postStatus !== 'Published' && (
                <span className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200">
                  {postStatus}
                </span>
              )}
              {post.pinned && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-accent">
                  <Pin className="w-3 h-3" />
                  Pinned
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {categoryLabel}
              </span>
              <span>·</span>
              <span className="tabular-nums">{formatRelativeTime(post.createdAt)}</span>
              {post.contentType && (
                <>
                  <span>·</span>
                  <span>{post.contentType}</span>
                </>
              )}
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
              className={`min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center transition-colors ${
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
              className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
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

      {/* Headline & Summary */}
      {(post.title || post.summary) && (
        <div className="px-4 pb-2 space-y-1.5">
          {post.title && (
            <h3 className="text-[16px] sm:text-[17px] font-bold tracking-tight text-slate-900 dark:text-slate-50 leading-snug">
              {post.title}
            </h3>
          )}
          {post.summary && (
            <p className="text-[13.5px] font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
              {post.summary}
            </p>
          )}
        </div>
      )}

      {/* Main Body */}
      <div className="px-4 pb-3 space-y-1.5">
        <p className="text-[14px] leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-line break-words">
          {renderedBody}
        </p>
        {isLongBody && (
          <button
            type="button"
            onClick={() => setExpandedBody(true)}
            className="min-h-[44px] inline-flex items-center text-xs font-semibold text-accent hover:underline"
          >
            Read full briefing
          </button>
        )}
      </div>

      {/* Actionable Takeaway Callout */}
      {post.actionableTakeaway && (
        <div className="px-4 pb-3">
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/75 dark:bg-amber-950/25 px-3.5 py-2.5 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              <Lightbulb className="w-3.5 h-3.5 shrink-0" />
              <span>Actionable Takeaway</span>
            </div>
            <p className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-100">
              {post.actionableTakeaway}
            </p>
          </div>
        </div>
      )}

      {/* Tags */}
      {post.tags && post.tags.length > 0 && (
        <div className="px-4 pb-3 flex flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
          {post.tags.slice(0, 6).map((tag) => (
            <span key={tag} className="font-medium">
              #{tag}
            </span>
          ))}
        </div>
      )}

      {/* Source Citation Chips */}
      {safeSources.length > 0 && (
        <div className="px-4 pb-3 space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Verified Sources
          </p>
          <div className="flex flex-wrap gap-1.5">
            {safeSources.map((src, idx) => (
              <a
                key={`${src.url}_${idx}`}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 hover:border-accent hover:text-accent text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                <span className="truncate max-w-[190px]">{src.title}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Images */}
      {post.imageUrls && post.imageUrls.length > 0 && (
        <div className="pb-1">
          <PostImageGrid urls={post.imageUrls} />
        </div>
      )}

      {/* Draft Moderation Bar (Owner/Admin Only) */}
      {isAdmin && postStatus !== 'Published' && (
        <div className="px-4 py-2.5 border-t border-amber-200/70 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-medium text-amber-800 dark:text-amber-200">
            {postStatus === 'Draft' ? 'Draft pending review' : 'Archived post'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPublishDraft(post)}
              className="min-h-[44px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Approve & Publish</span>
            </button>
            {postStatus === 'Draft' && (
              <button
                type="button"
                onClick={() => onArchivePost(post)}
                className="min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archive</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Quiet Counts Summary */}
      {(likesCount > 0 || post.reactionCount > 0 || post.commentCount > 0) && (
        <div className="px-4 py-2 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <div className="flex items-center gap-3">
            {likesCount > 0 && (
              <span className="inline-flex items-center gap-1 font-medium">
                <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500" />
                {likesCount} {likesCount === 1 ? 'like' : 'likes'}
              </span>
            )}
            {post.reactionCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenReactions(post)}
                className="inline-flex items-center gap-1.5 hover:underline"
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
                  {post.reactionCount} {post.reactionCount === 1 ? 'reaction' : 'reactions'}
                </span>
              </button>
            )}
          </div>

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
            className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Scannable Action Bar (44px+ minimum touch targets) */}
      <div
        className={`mx-3 border-t border-slate-100 dark:border-slate-800 py-1 grid gap-1 ${
          isStaff && !isGuest ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        <button
          type="button"
          onClick={() => void handleToggleLike()}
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
            isLikedByMe
              ? 'text-rose-600 dark:text-rose-400 bg-rose-50/70 dark:bg-rose-950/30'
              : activeReactionMeta
                ? `${activeReactionMeta.colorClass} bg-slate-50 dark:bg-slate-800/70`
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <Heart className={`w-4 h-4 ${isLikedByMe ? 'fill-rose-500 text-rose-500' : ''}`} />
          <span>{likesCount > 0 ? `Like (${likesCount})` : 'Like'}</span>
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

        {isStaff && !isGuest && (
          <button
            type="button"
            onClick={() => onOpenShareToIChat(post)}
            className="min-h-[44px] rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold text-accent hover:bg-accent-soft/60 transition-colors"
          >
            <Hash className="w-4 h-4 shrink-0" />
            <span className="truncate">iChat</span>
          </button>
        )}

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
            className="min-h-[32px] text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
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
              onClick={() =>
                onRequireAuth?.('signin', 'Sign in or create a free Client account to write a comment.')
              }
              className="w-full min-h-[44px] px-4 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-left text-xs text-slate-500 dark:text-slate-400 hover:border-accent transition-colors"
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
                className="flex-1 min-w-0 min-h-[44px] px-3.5 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={!commentText.trim() || postingComment}
                aria-label="Send comment"
                className="min-w-[44px] min-h-[44px] rounded-full bg-accent hover:bg-accent-hover disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition-colors"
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
  initialTab,
  onTabChange,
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
    const raw =
      Array.isArray(config.feedGroups) && config.feedGroups.length > 0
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

  // Navigation & Filter State (primaryTab reserved for staff/admin subviews: 'drafts' | 'ai_chat' | 'ai_controls')
  const [primaryTab, setPrimaryTab] = useState<FeedPrimaryTab>(() =>
    initialTab === 'drafts' || initialTab === 'ai_chat' || initialTab === 'ai_controls' ? initialTab : 'all',
  );
  const [selectedCategory, setSelectedCategory] = useUrlQueryState<'All' | FeedCategory>('fcat', 'All');
  const [focusedPostId, setFocusedPostId] = useUrlQueryState<string>('post', '');
  const [focusedPostDoc, setFocusedPostDoc] = useState<FeedPost | null>(null);
  const [loadingFocusedPost, setLoadingFocusedPost] = useState(false);
  const [focusedPostNotFound, setFocusedPostNotFound] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [searchMode, setSearchMode] = useState(false);
  const [searchText, setSearchText] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const normalized: FeedPrimaryTab =
      initialTab === 'drafts' || initialTab === 'ai_chat' || initialTab === 'ai_controls'
        ? initialTab
        : 'all';
    if (normalized !== primaryTab) {
      setPrimaryTab(normalized);
    }
  }, [initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectPrimaryTab = (next: FeedPrimaryTab) => {
    setPrimaryTab(next);
    onTabChange?.(next);
  };

  // Paginated Feed State (limit 15 per load)
  const [livePosts, setLivePosts] = useState<FeedPost[]>([]);
  const [olderPosts, setOlderPosts] = useState<FeedPost[]>([]);
  const [cursorDoc, setCursorDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState('');

  const [clientProfiles, setClientProfiles] = useState<CrmClientPublicProfile[]>([]);
  const [inspectedClient, setInspectedClient] = useState<CrmClientPublicProfile | null>(null);
  const [momentumSheetOpen, setMomentumSheetOpen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);

  // Share to iChat modal (#general or #sales)
  const [ichatSharePost, setIchatSharePost] = useState<FeedPost | null>(null);
  const [sharingToChannel, setSharingToChannel] = useState<'#general' | '#sales' | null>(null);

  useEffect(() => {
    const onGoHome = () => {
      setPrimaryTab('all');
      setSelectedCategory('All');
      setSearchText('');
      setSearchMode(false);
    };
    window.addEventListener('iclient:go-feed-home', onGoHome);
    return () => window.removeEventListener('iclient:go-feed-home', onGoHome);
  }, []);

  // Reactions modal
  const [reactionsModalPost, setReactionsModalPost] = useState<FeedPost | null>(null);
  const [reactionsList, setReactionsList] = useState<CrmFeedReaction[]>([]);
  const [reactionsLoading, setReactionsLoading] = useState(false);

  // Composer modal
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftGroupId, setDraftGroupId] = useState<string>('updates');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCategory, setDraftCategory] = useState<FeedCategory | ''>('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftTakeaway, setDraftTakeaway] = useState('');
  const [draftSourceUrl, setDraftSourceUrl] = useState('');
  const [draftProjectType, setDraftProjectType] = useState('');
  const [draftImageInput, setDraftImageInput] = useState('');
  const [draftImageUrls, setDraftImageUrls] = useState<string[]>([]);
  const [draftClientId, setDraftClientId] = useState('');
  const [draftPinned, setDraftPinned] = useState(false);
  const [composerPostAsMain, setComposerPostAsMain] = useState(true);
  const [composerIsAi, setComposerIsAi] = useState(false);
  const [composerAiModel, setComposerAiModel] = useState('');
  const [composerTags, setComposerTags] = useState<string[]>([]);
  const [submittingPost, setSubmittingPost] = useState(false);

  const [aiConfig, setAiConfig] = useState<AiFeedConfig>({
    ...DEFAULT_AI_FEED_CONFIG,
    updatedAt: null,
  });
  const [staffProfiles, setStaffProfiles] = useState<CrmStaffPublic[]>([]);
  const [browserNotifPerm, setBrowserNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission(),
  );

  useEffect(() => {
    if (postableGroups.length > 0 && !postableGroups.some((g) => g.id === draftGroupId)) {
      setDraftGroupId(postableGroups[0].id);
    }
  }, [postableGroups, draftGroupId]);

  useEffect(() => {
    if (searchMode) {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [searchMode]);

  useEffect(() => {
    if (guestMode || !profile) return;
    void syncClientPublicMomentumSnapshots(profile);
    if (isStaff) {
      void listAgencyStaffProfiles().then((list) => setStaffProfiles(list));
    }
    if (!isAdmin) return;
    const unsubCfg = subscribeAiFeedConfig(
      (cfg) => setAiConfig(cfg),
      () => {},
    );
    return () => unsubCfg();
  }, [profile, guestMode, isStaff, isAdmin]);

  useEffect(() => {
    setLoadingPosts(true);
    setFeedError('');
    const unsubPosts = subscribeFeedPosts(
      (list, meta) => {
        setLivePosts(list);
        setCursorDoc((prev) => (olderPosts.length === 0 ? meta.lastDoc : prev));
        setHasMorePosts((prev) => (olderPosts.length === 0 ? meta.hasMore : prev));
        setLoadingPosts(false);
      },
      (err) => {
        console.error('Feed load error:', err);
        setFeedError('Could not load community feed right now.');
        setLoadingPosts(false);
      },
      FEED_PAGE_SIZE,
    );
    const unsubClients = subscribeClientPublicProfiles(
      (list) => setClientProfiles(list),
      () => {},
    );
    return () => {
      unsubPosts();
      unsubClients();
    };
  }, [olderPosts.length, refreshTick]);

  useEffect(() => {
    const onRefresh = () => {
      setOlderPosts([]);
      setRefreshTick((t) => t + 1);
    };
    window.addEventListener(APP_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(APP_REFRESH_EVENT, onRefresh);
  }, []);

  useEffect(() => {
    const cleanId = focusedPostId.trim();
    if (!cleanId) {
      setFocusedPostDoc(null);
      setFocusedPostNotFound(false);
      setLoadingFocusedPost(false);
      return;
    }
    const existing = livePosts.find((p) => p.id === cleanId) || olderPosts.find((p) => p.id === cleanId);
    if (existing) {
      setFocusedPostDoc(existing);
      setFocusedPostNotFound(false);
      setLoadingFocusedPost(false);
      return;
    }
    let cancelled = false;
    setLoadingFocusedPost(true);
    setFocusedPostNotFound(false);
    getDocumentById<FeedPost>('crm_feed_posts', cleanId)
      .then((docData) => {
        if (cancelled) return;
        if (docData && (docData.status === 'Published' || isAdmin)) {
          setFocusedPostDoc(docData);
          setFocusedPostNotFound(false);
        } else {
          setFocusedPostDoc(null);
          setFocusedPostNotFound(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFocusedPostDoc(null);
          setFocusedPostNotFound(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingFocusedPost(false);
      });
    return () => {
      cancelled = true;
    };
  }, [focusedPostId, livePosts, olderPosts, isAdmin]);

  const handleLoadMore = async () => {
    if (loadingMore || !cursorDoc || !hasMorePosts) return;
    setLoadingMore(true);
    try {
      const page = await fetchNextFeedPostsPage(cursorDoc, FEED_PAGE_SIZE);
      setOlderPosts((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...page.items.filter((x) => !seen.has(x.id))];
      });
      setCursorDoc(page.lastDoc);
      setHasMorePosts(page.hasMore);
    } catch {
      showToast('Could not load older posts.', 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const posts = useMemo<FeedPost[]>(() => {
    const merged = new Map<string, FeedPost>();
    for (const p of livePosts) merged.set(p.id, p);
    for (const p of olderPosts) {
      if (!merged.has(p.id)) merged.set(p.id, p);
    }
    return Array.from(merged.values()).sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      const at = a.createdAt?.toMillis?.() ?? 0;
      const bt = b.createdAt?.toMillis?.() ?? 0;
      return bt - at;
    });
  }, [livePosts, olderPosts]);

  const draftPosts = useMemo(
    () => posts.filter((p) => p.status === 'Draft'),
    [posts],
  );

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
      const status = p.status || 'Published';
      if (primaryTab === 'drafts') {
        if (!isAdmin || status !== 'Draft') return false;
      } else if (status !== 'Published') {
        return false;
      }

      if (selectedCategory !== 'All') {
        const matchesCat =
          p.category === selectedCategory ||
          p.groupLabel.toLowerCase() === selectedCategory.toLowerCase();
        if (!matchesCat) return false;
      }

      if (!q) return true;
      return (
        (p.title || '').toLowerCase().includes(q) ||
        (p.summary || '').toLowerCase().includes(q) ||
        (p.body || '').toLowerCase().includes(q) ||
        (p.actionableTakeaway || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.authorName || '').toLowerCase().includes(q) ||
        (p.clientName || '').toLowerCase().includes(q) ||
        (p.groupLabel || '').toLowerCase().includes(q) ||
        (p.projectType || '').toLowerCase().includes(q) ||
        (p.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [posts, primaryTab, selectedCategory, searchText, isAdmin]);

  const openComposer = () => {
    if (guestMode) {
      onRequireAuth?.(
        'signup',
        'Sign in or create a free Client account to publish posts in the feed.',
      );
      return;
    }
    setComposerIsAi(false);
    setComposerAiModel('');
    setComposerTags([]);
    if (selectedCategory !== 'All') {
      setDraftCategory(selectedCategory);
    }
    setComposerOpen(true);
  };

  const handleEditAiDraftInComposer = (
    draft: AiFeedChatDraft,
    modelLabel: string,
    useMainProfile: boolean,
  ) => {
    setDraftTitle(draft.title);
    setDraftSummary(draft.summary);
    setDraftBody(draft.body);
    setDraftCategory(draft.category);
    setDraftTakeaway(draft.actionableTakeaway);
    setDraftSourceUrl(draft.sources?.[0]?.url || '');
    setComposerPostAsMain(useMainProfile);
    setComposerIsAi(true);
    setComposerAiModel(modelLabel);
    setComposerTags(draft.tags || []);
    setComposerOpen(true);
  };

  const handleEnableBrowserAlerts = async () => {
    const next = await requestBrowserNotificationPermission();
    setBrowserNotifPerm(next);
    if (next === 'granted') {
      showToast('Web notifications enabled! You will receive live browser alerts for published Feed posts.', 'success');
    } else if (next === 'denied') {
      showToast('Browser notifications were blocked. Allow them in your browser site settings.', 'info');
    }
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

    const cleanSource = sanitizeCitationUrl(draftSourceUrl);
    const sources = cleanSource
      ? [{ title: new URL(cleanSource).hostname.replace(/^www\./, ''), url: cleanSource }]
      : [];

    const mainProfileResolved =
      isStaff && composerPostAsMain
        ? (() => {
            if (isAdmin && aiConfig.mainProfileUid) {
              const matchedStaff = staffProfiles.find((s) => s.uid === aiConfig.mainProfileUid);
              return {
                uid: aiConfig.mainProfileUid,
                displayName:
                  matchedStaff?.displayName ||
                  aiConfig.mainProfileName ||
                  profile.displayName ||
                  'IGDMA',
                photoURL: matchedStaff?.avatarUrl || aiConfig.mainProfilePhotoUrl || profile.photoURL,
              };
            }
            return {
              uid: profile.uid,
              displayName: profile.displayName || profile.email.split('@')[0] || 'IGDMA',
              photoURL: profile.photoURL,
            };
          })()
        : null;

    setSubmittingPost(true);
    try {
      const result = await createFeedPost({
        profile,
        groupId: chosenGroup.id,
        groupLabel: chosenGroup.label,
        title: draftTitle.trim() || undefined,
        summary: draftSummary.trim() || undefined,
        body: draftBody,
        category: draftCategory || undefined,
        actionableTakeaway: draftTakeaway.trim() || undefined,
        sources,
        tags: composerTags,
        isAiGenerated: composerIsAi,
        aiModel: composerAiModel || undefined,
        mainProfile: mainProfileResolved,
        imageUrls: draftImageUrls,
        projectType: draftProjectType.trim() || undefined,
        clientSnapshot: attachedSnapshot,
        pinned: isStaff && draftPinned,
      });
      setDraftTitle('');
      setDraftSummary('');
      setDraftBody('');
      setDraftTakeaway('');
      setDraftSourceUrl('');
      setDraftCategory('');
      setDraftProjectType('');
      setDraftImageInput('');
      setDraftImageUrls([]);
      setDraftClientId('');
      setDraftPinned(false);
      setComposerIsAi(false);
      setComposerAiModel('');
      setComposerTags([]);
      setComposerOpen(false);
      showToast(
        `Published to Feed! Notified ${result.inAppCount} app/web & ${result.emailCount} email recipients.`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not publish post.', 'error');
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleOpenReactions = async (post: FeedPost) => {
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

  const handleTogglePin = async (post: FeedPost) => {
    try {
      await togglePinFeedPost(post.id, !post.pinned);
      showToast(post.pinned ? 'Post unpinned.' : 'Post pinned to top.', 'success');
    } catch {
      showToast('Could not update pin state.', 'error');
    }
  };

  const handlePublishDraft = async (post: FeedPost) => {
    try {
      const notifyStats = await updateFeedPostStatus(post.id, 'Published', profile);
      showToast(
        `Post published! Notified ${notifyStats.inAppCount} app/web & ${notifyStats.emailCount} email recipients.`,
        'success',
      );
    } catch {
      showToast('Could not publish post.', 'error');
    }
  };

  const handleArchivePost = async (post: FeedPost) => {
    try {
      await updateFeedPostStatus(post.id, 'Archived');
      showToast('Post archived.', 'success');
    } catch {
      showToast('Could not archive post.', 'error');
    }
  };

  const handleDeletePost = async (post: FeedPost) => {
    try {
      await deleteFeedPost(post.id);
      showToast('Post deleted.', 'success');
    } catch {
      showToast('Could not delete post.', 'error');
    }
  };

  const handleSharePost = async (post: FeedPost) => {
    const configuredOrigin = (import.meta.env.VITE_PUBLIC_WEB_URL || '').trim().replace(/\/+$/, '');
    const isLocalApkOrigin =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'appassets.androidplatform.net' ||
        window.location.hostname === 'localhost');
    const webOrigin =
      configuredOrigin ||
      (isLocalApkOrigin
        ? 'https://ais-pre-f3vl3e5t7ov2hqav5cn7by-597638188361.asia-northeast1.run.app'
        : window.location.origin);
    const url = `${webOrigin}/post/${encodeURIComponent(post.id)}`;
    const snippet = `${post.title || post.authorName}: ${(post.summary || post.body).slice(0, 120)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${post.title || post.authorName} · IGDMA Feed`, text: snippet, url });
        return;
      }
      await navigator.clipboard?.writeText(url);
      showToast('Post link copied! Opens in iClient app or browser.', 'success');
    } catch {
      // user cancelled native share sheet
    }
  };

  const handleSendToIChatChannel = async (channel: '#general' | '#sales') => {
    if (!profile || !ichatSharePost || sharingToChannel) return;
    setSharingToChannel(channel);
    try {
      const res = await shareFeedPostToIChat({
        post: ichatSharePost,
        targetChannel: channel,
        profile,
      });
      setIchatSharePost(null);
      showToast(`Shared briefing to ${res.roomName} in iChat.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not share to iChat.', 'error');
    } finally {
      setSharingToChannel(null);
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

  const showAdminSubBar =
    !guestMode && ((isAdmin && (draftPosts.length > 0 || true)) || isStaff);

  return (
    <div className="px-0 py-0 space-y-3 md:space-y-4">
      {/* Unified Sticky Category Filter + Search Bar — seamlessly attached to top header on Web & Mobile */}
      <div className="sticky top-[52px] md:top-14 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shadow-2xs">
        <div className="max-w-[1440px] mx-auto md:px-6">
        {searchMode ? (
          <div className="flex items-center gap-2 px-3 sm:px-4 md:px-0 min-h-[48px]">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') closeSearch();
              }}
              placeholder="Search headlines, trends, SEO, takeaways, authors..."
              aria-label="Search AI marketing & community feed"
              className="flex-1 min-w-0 min-h-[42px] bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 px-2 min-h-[40px]"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={closeSearch}
              aria-label="Close feed search"
              className="min-w-[40px] min-h-[40px] -mr-1 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center min-h-[48px]">
            <div className="flex-1 min-w-0 overflow-x-auto no-scrollbar px-3 sm:px-4 md:px-0 py-2">
              <div className="flex items-center justify-start sm:justify-center md:justify-start md:flex-wrap gap-1.5 sm:gap-2">
                {(['All', ...FEED_CATEGORIES] as const).map((cat) => {
                  const active = primaryTab === 'all' && selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        if (primaryTab !== 'all') selectPrimaryTab('all');
                        setSelectedCategory(cat);
                      }}
                      className={`shrink-0 whitespace-nowrap min-h-[36px] px-3.5 sm:px-4 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                        active
                          ? 'bg-slate-900 dark:bg-accent text-white border-slate-900 dark:border-accent shadow-2xs'
                          : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}

                {showAdminSubBar && isAdmin && draftPosts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => selectPrimaryTab(primaryTab === 'drafts' ? 'all' : 'drafts')}
                    className={`shrink-0 whitespace-nowrap min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                      primaryTab === 'drafts'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                    }`}
                  >
                    Drafts ({draftPosts.length})
                  </button>
                )}

                {showAdminSubBar && isStaff && (
                  <button
                    type="button"
                    onClick={() => selectPrimaryTab(primaryTab === 'ai_chat' ? 'all' : 'ai_chat')}
                    className={`shrink-0 whitespace-nowrap min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 transition-all ${
                      primaryTab === 'ai_chat'
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                        : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100'
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>AI Post Chat</span>
                  </button>
                )}

                {showAdminSubBar && isAdmin && (
                  <button
                    type="button"
                    onClick={() => selectPrimaryTab(primaryTab === 'ai_controls' ? 'all' : 'ai_controls')}
                    className={`shrink-0 whitespace-nowrap min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 transition-all ${
                      primaryTab === 'ai_controls'
                        ? 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-600 shadow-2xs'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>AI Controls</span>
                  </button>
                )}
              </div>
            </div>

            {!guestMode && browserNotifPerm === 'default' && (
              <button
                type="button"
                onClick={() => void handleEnableBrowserAlerts()}
                title="Enable Web Browser Alerts for new Feed posts"
                className="shrink-0 whitespace-nowrap min-h-[46px] px-3 border-l border-slate-200 dark:border-slate-800 inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:bg-accent-soft/50 transition-colors"
              >
                <Bell className="w-4 h-4" />
                <span className="hidden sm:inline">Web Alerts</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSearchMode(true)}
              aria-label="Search feed"
              title="Search feed"
              className="shrink-0 min-w-[46px] min-h-[46px] border-l border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          </div>
        )}
        </div>
      </div>

      {/* Main Layout */}
      <div className="max-w-[1440px] mx-auto px-3 sm:px-4 md:px-6 md:pt-1 flex flex-col lg:flex-row lg:items-start gap-3 lg:gap-5">
        <div className="flex-1 min-w-0 max-w-[720px] lg:mx-auto space-y-3 mx-0">
          {primaryTab === 'ai_controls' && isAdmin && profile ? (
            <AiFeedControlsPanel
              profile={profile}
              draftPosts={draftPosts}
              onOpenChat={() => selectPrimaryTab('ai_chat')}
            />
          ) : primaryTab === 'ai_chat' && isStaff && profile ? (
            <AiFeedChatbox
              profile={profile}
              onPostPublished={() => selectPrimaryTab('all')}
              onEditInComposer={handleEditAiDraftInComposer}
            />
          ) : (
            <>
              {/* Compact Composer Card */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 sm:px-4 py-3 flex items-center gap-2.5 sm:gap-3">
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
                  Share a marketing insight or project milestone...
                </button>
                {isStaff && !guestMode && (
                  <button
                    type="button"
                    onClick={() => selectPrimaryTab('ai_chat')}
                    aria-label="Create post with AI Chat"
                    title="Chat with free AI models to draft a post"
                    className="min-h-[44px] px-3 rounded-full border border-slate-300 dark:border-slate-700 hover:border-accent text-slate-700 dark:text-slate-200 hover:text-accent text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                  >
                    <Bot className="w-4 h-4 text-accent" />
                    <span className="hidden sm:inline">AI Chat</span>
                  </button>
                )}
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
                  className="lg:hidden w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-left"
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
                <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
                  {feedError}
                </div>
              )}

              {/* Shared Post Deep-Link View (?post=<id>) */}
              {focusedPostId.trim() && (
                <div className="space-y-3 feed-fade-in">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setFocusedPostId('')}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back to All Posts
                    </button>
                    <span className="text-[11px] font-mono text-slate-400">Shared Post</span>
                  </div>
                  {loadingFocusedPost ? (
                    <FeedSkeleton />
                  ) : focusedPostDoc ? (
                    <FeedPostCard
                      post={focusedPostDoc}
                      currentUserUid={profile?.uid || ''}
                      isAdmin={isAdmin}
                      isStaff={isStaff}
                      isGuest={guestMode}
                      onRequireAuth={onRequireAuth}
                      publicProfile={
                        focusedPostDoc.clientId ? clientProfileMap.get(focusedPostDoc.clientId) : undefined
                      }
                      onInspectClient={(snap) => setInspectedClient(snap)}
                      onOpenReactions={(p) => void handleOpenReactions(p)}
                      onTogglePin={(p) => void handleTogglePin(p)}
                      onPublishDraft={(p) => void handlePublishDraft(p)}
                      onArchivePost={(p) => void handleArchivePost(p)}
                      onDelete={(p) => {
                        setFocusedPostId('');
                        void handleDeletePost(p);
                      }}
                      onShare={(p) => void handleSharePost(p)}
                      onOpenShareToIChat={(p) => setIchatSharePost(p)}
                    />
                  ) : focusedPostNotFound ? (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-8 text-center space-y-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Post not found or unavailable
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        This shared post may have been archived or removed.
                      </p>
                      <button
                        type="button"
                        onClick={() => setFocusedPostId('')}
                        className="mt-1 inline-flex items-center gap-1.5 px-4 h-9 rounded-full bg-accent text-white text-xs font-semibold"
                      >
                        Browse All Posts
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              {/* Posts */}
              {!focusedPostId.trim() && (loadingPosts ? (
                <FeedSkeleton />
              ) : filteredPosts.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-12 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
                    <Sparkles className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {searchText.trim()
                        ? 'No matching briefings or posts'
                        : selectedCategory !== 'All'
                          ? `No ${selectedCategory} posts yet`
                          : 'AI Marketing & Community Feed'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                      {searchText.trim() || selectedCategory !== 'All'
                        ? 'Try another keyword or switch category filters to view more insights.'
                        : 'Share a project win, marketing insight, or launch automated Gemini research from AI Controls.'}
                    </p>
                  </div>
                  <div className="pt-1 flex items-center justify-center gap-2 flex-wrap">
                    {(searchText.trim() || selectedCategory !== 'All') ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory('All');
                          closeSearch();
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
                      >
                        Reset Filters
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={openComposer}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors"
                      >
                        Create First Post
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => selectPrimaryTab('ai_controls')}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Open AI Controls
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 feed-fade-in">
                  {filteredPosts.map((post) => (
                    <FeedPostCard
                      key={post.id}
                      post={post}
                      currentUserUid={profile?.uid || ''}
                      isAdmin={isAdmin}
                      isStaff={isStaff}
                      isGuest={guestMode}
                      onRequireAuth={onRequireAuth}
                      publicProfile={post.clientId ? clientProfileMap.get(post.clientId) : undefined}
                      onInspectClient={(snap) => setInspectedClient(snap)}
                      onOpenReactions={(p) => void handleOpenReactions(p)}
                      onTogglePin={(p) => void handleTogglePin(p)}
                      onPublishDraft={(p) => void handlePublishDraft(p)}
                      onArchivePost={(p) => void handleArchivePost(p)}
                      onDelete={(p) => void handleDeletePost(p)}
                      onShare={(p) => void handleSharePost(p)}
                      onOpenShareToIChat={(p) => setIchatSharePost(p)}
                    />
                  ))}

                  {/* Spark-Quota-Friendly Cursor Pagination (15 per load) */}
                  {hasMorePosts && (
                    <div className="pt-2 pb-4 flex justify-center">
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMore()}
                        className="min-h-[44px] px-5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                      >
                        {loadingMore ? 'Loading more...' : `Load More (${FEED_PAGE_SIZE} per page)`}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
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
            {!guestMode && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="w-full min-h-[44px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <LayoutDashboard className="w-4 h-4 text-slate-400" />
                  <span>Open Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="w-full min-h-[44px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <FolderKanban className="w-4 h-4 text-slate-400" />
                  <span>View Projects</span>
                </button>
              </>
            )}
            {isStaff && !guestMode && (
              <button
                type="button"
                onClick={() => selectPrimaryTab('ai_chat')}
                className="w-full min-h-[44px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Bot className="w-4 h-4 text-accent" />
                <span>AI Post Chatbox</span>
              </button>
            )}
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => selectPrimaryTab('ai_controls')}
                  className="w-full min-h-[44px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/30 transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>AI Feed Controls</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('admin', 'feed_groups')}
                  className="w-full min-h-[44px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-medium text-accent hover:bg-accent-soft transition-colors"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                  <span>Manage Feed Groups</span>
                </button>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Share to iChat Channel Modal (#general or #sales) */}
      <Modal
        open={Boolean(ichatSharePost)}
        onClose={() => setIchatSharePost(null)}
        title="Share Briefing to iChat"
        description="Send this post directly into an agency team channel with its actionable takeaway and top source."
        size="sm"
      >
        {ichatSharePost && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-1">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {ichatSharePost.title || ichatSharePost.groupLabel}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-3">
                {ichatSharePost.summary || ichatSharePost.body}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={Boolean(sharingToChannel)}
                onClick={() => void handleSendToIChatChannel('#general')}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-accent hover:bg-accent-soft/50 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Hash className="w-4 h-4 text-accent" />
                <span>{sharingToChannel === '#general' ? 'Sending...' : 'Send to #general'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(sharingToChannel)}
                onClick={() => void handleSendToIChatChannel('#sales')}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:border-accent hover:bg-accent-soft/50 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Hash className="w-4 h-4 text-emerald-600" />
                <span>{sharingToChannel === '#sales' ? 'Sending...' : 'Send to #sales'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Post Modal */}
      <Modal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        title="Create Feed Post"
        description="Publish a marketing insight, trend briefing, or project update."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="feed-composer-form"
              disabled={submittingPost || !draftBody.trim()}
              className="min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold transition-colors"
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
                Category
              </label>
              <select
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value as FeedCategory | '')}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="">General Community Update</option>
                {FEED_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Group / Project Type
              </label>
              <input
                type="text"
                value={draftProjectType}
                onChange={(e) => setDraftProjectType(e.target.value)}
                maxLength={120}
                placeholder="e.g. Local SEO, Meta Ads"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Headline (optional)
            </label>
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              maxLength={200}
              placeholder="e.g. Google AI Overviews CTR Shift — Q2 Playbook"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Summary (optional)
            </label>
            <input
              type="text"
              value={draftSummary}
              onChange={(e) => setDraftSummary(e.target.value)}
              maxLength={800}
              placeholder="1-2 sentence executive highlight shown above the body"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Update / Briefing
            </label>
            <textarea
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              maxLength={5000}
              rows={4}
              required
              placeholder="Share progress, campaign benchmarks, or strategy insights..."
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 resize-none focus:outline-none focus:border-accent"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Actionable Takeaway (optional)
            </label>
            <input
              type="text"
              value={draftTakeaway}
              onChange={(e) => setDraftTakeaway(e.target.value)}
              maxLength={1200}
              placeholder="Concrete next step readers can execute this week..."
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Reference Source URL (optional HTTPS)
            </label>
            <input
              type="url"
              value={draftSourceUrl}
              onChange={(e) => setDraftSourceUrl(e.target.value)}
              placeholder="https://developers.google.com/search/blog"
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          {isStaff ? (
            <div className="space-y-3">
              {isAdmin && (
                <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 cursor-pointer min-h-[44px]">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <UserCheck className="w-4 h-4 text-accent" />
                    Post with Main Profile ({aiConfig.mainProfileName || profile?.displayName || 'Agency'})
                  </span>
                  <input
                    type="checkbox"
                    checked={composerPostAsMain}
                    onChange={(e) => setComposerPostAsMain(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                </label>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Attach Public Client Snapshot (optional)
                </label>
                <select
                  value={draftClientId}
                  onChange={(e) => setDraftClientId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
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
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-h-[44px]">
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
                className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleAddImageUrl}
                className="px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0"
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

      {/* Reactions Roster Modal */}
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
      />
    </div>
  );
};
