import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  ExternalLink,
  FileEdit,
  Globe,
  Lightbulb,
  Loader2,
  Send,
  Sparkles,
  UserCheck,
  Wand2,
} from 'lucide-react';
import { useToast } from '../ui/Toast';
import {
  createFeedPost,
  fetchFreeAiModels,
  listAgencyStaffProfiles,
  sanitizeCitationUrl,
  sendAiFeedChat,
  subscribeAiFeedConfig,
} from '../../services/feedService';
import {
  DEFAULT_AI_FEED_CONFIG,
  FEED_CATEGORIES,
  isOwnerOrAdminRole,
  type AiFeedChatDraft,
  type AiFeedChatTurn,
  type AiFeedConfig,
  type CrmStaffPublic,
  type CrmUser,
  type FeedCategory,
  type FreeAiModelInfo,
} from '../../types/crm';

interface AiFeedChatboxProps {
  profile: CrmUser;
  onPostPublished?: () => void;
  onEditInComposer?: (draft: AiFeedChatDraft, modelLabel: string, useMainProfile: boolean) => void;
}

const STARTER_PROMPTS = [
  'Research the biggest 2026 Google Search / AI Overviews shift and draft a feed post.',
  'Draft a practical Paid Ads ROI business tip for e-commerce & service founders.',
  'Write a step-by-step CRO landing page audit post with an actionable takeaway.',
  'Create a concise LinkedIn & Social Media growth briefing for our agency clients.',
];

const PROVIDER_ORDER: FreeAiModelInfo['provider'][] = [
  'Google Gemini',
  'OpenRouter Free',
  'Groq Free',
  'Hugging Face Free',
  'GitHub Models',
];

export const AiFeedChatbox: React.FC<AiFeedChatboxProps> = ({
  profile,
  onPostPublished,
  onEditInComposer,
}) => {
  const { showToast } = useToast();
  const isAdmin = isOwnerOrAdminRole(profile.role);

  const [models, setModels] = useState<FreeAiModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelsError, setModelsError] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('gemini-helium');
  const [selectedCategory, setSelectedCategory] = useState<FeedCategory>('Trend');

  const [aiConfig, setAiConfig] = useState<AiFeedConfig>({
    ...DEFAULT_AI_FEED_CONFIG,
    updatedAt: null,
  });
  const [staffProfiles, setStaffProfiles] = useState<CrmStaffPublic[]>([]);
  const [postAsMainProfile, setPostAsMainProfile] = useState(true);
  const [selectedMainUid, setSelectedMainUid] = useState(profile.uid);

  const [turns, setTurns] = useState<AiFeedChatTurn[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [publishingTurnIdx, setPublishingTurnIdx] = useState<number | null>(null);
  const [publishedTurnIdx, setPublishedTurnIdx] = useState<Record<number, string>>({});

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoadingModels(true);
    fetchFreeAiModels()
      .then((list) => {
        if (!mounted) return;
        setModels(list);
        const firstReady = list.find((m) => m.available);
        if (firstReady) {
          setSelectedModelId(firstReady.id);
        }
        setModelsError('');
      })
      .catch((err) => {
        if (!mounted) return;
        setModelsError(err instanceof Error ? err.message : 'Could not load AI models.');
      })
      .finally(() => {
        if (mounted) setLoadingModels(false);
      });

    void listAgencyStaffProfiles().then((list) => {
      if (mounted) setStaffProfiles(list);
    });

    const unsubCfg = subscribeAiFeedConfig(
      (cfg) => {
        if (!mounted) return;
        setAiConfig(cfg);
        setPostAsMainProfile(cfg.postAsMainProfile !== false);
        if (cfg.mainProfileUid) {
          setSelectedMainUid(cfg.mainProfileUid);
        }
      },
      () => {},
    );

    return () => {
      mounted = false;
      unsubCfg();
    };
  }, []);

  useEffect(() => {
    if (turns.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [turns.length, sending]);

  const groupedModels = useMemo(() => {
    return PROVIDER_ORDER.map((provider) => ({
      provider,
      items: models.filter((m) => m.provider === provider),
    })).filter((g) => g.items.length > 0);
  }, [models]);

  const activeModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) || null,
    [models, selectedModelId],
  );

  const readyModelCount = useMemo(
    () => models.filter((m) => m.available).length,
    [models],
  );

  const resolvedMainProfile = useMemo(() => {
    if (!postAsMainProfile) return null;
    if (isAdmin && selectedMainUid) {
      const fromStaff = staffProfiles.find((s) => s.uid === selectedMainUid);
      if (fromStaff) {
        return {
          uid: fromStaff.uid,
          displayName: fromStaff.displayName,
          photoURL: fromStaff.avatarUrl,
        };
      }
      if (aiConfig.mainProfileUid === selectedMainUid && aiConfig.mainProfileName) {
        return {
          uid: aiConfig.mainProfileUid,
          displayName: aiConfig.mainProfileName,
          photoURL: aiConfig.mainProfilePhotoUrl,
        };
      }
    }
    if (isAdmin && aiConfig.mainProfileUid && aiConfig.mainProfileName) {
      return {
        uid: aiConfig.mainProfileUid,
        displayName: aiConfig.mainProfileName,
        photoURL: aiConfig.mainProfilePhotoUrl,
      };
    }
    return {
      uid: profile.uid,
      displayName: profile.displayName || profile.email.split('@')[0] || 'Agency',
      photoURL: profile.photoURL,
    };
  }, [postAsMainProfile, isAdmin, selectedMainUid, staffProfiles, aiConfig, profile]);

  const handleSend = async (promptOverride?: string, forceDraft = false) => {
    const text = (promptOverride ?? inputText).trim();
    if (!text || sending) return;
    if (activeModel && !activeModel.available) {
      showToast(
        `${activeModel.label} needs ${activeModel.envSecretName} configured in Secrets. Select a ready model instead.`,
        'error',
      );
      return;
    }

    const nextTurns: AiFeedChatTurn[] = [...turns, { role: 'user', content: text }];
    setTurns(nextTurns);
    if (!promptOverride) setInputText('');
    setSending(true);

    try {
      const res = await sendAiFeedChat({
        modelId: selectedModelId,
        messages: nextTurns.map((t) => ({ role: t.role, content: t.content })),
        category: selectedCategory,
        contentType:
          selectedCategory === 'Business Tip'
            ? 'Business Tip'
            : selectedCategory === 'Trend'
              ? 'Trend'
              : 'Tactical',
        generatePost: forceDraft,
        focusIndustries: aiConfig.focusIndustries,
        excludedDomains: aiConfig.excludedDomains,
      });

      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.reply,
          modelLabel: res.modelLabel,
          draftPost: res.draftPost,
        },
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI request failed.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handlePublishDraft = async (
    turnIdx: number,
    draft: AiFeedChatDraft,
    modelLabel: string | undefined,
    status: 'Published' | 'Draft',
  ) => {
    if (publishingTurnIdx !== null) return;
    setPublishingTurnIdx(turnIdx);

    try {
      const groupId =
        draft.category === 'SEO'
          ? 'seo'
          : draft.category === 'Paid Ads'
            ? 'paid_ads'
            : 'updates';
      const groupLabel =
        draft.category === 'SEO'
          ? 'SEO'
          : draft.category === 'Paid Ads'
            ? 'Paid Ads'
            : 'Updates';

      const result = await createFeedPost({
        profile,
        groupId,
        groupLabel,
        title: draft.title,
        summary: draft.summary,
        body: draft.body,
        category: draft.category,
        contentType: draft.contentType,
        actionableTakeaway: draft.actionableTakeaway,
        sources: draft.sources,
        tags: draft.tags,
        status,
        isAiGenerated: true,
        aiModel: modelLabel || selectedModelId,
        mainProfile: postAsMainProfile
          ? resolvedMainProfile
          : {
              uid: profile.uid,
              displayName: 'IGDMA AI Research',
              photoURL: undefined,
            },
      });

      setPublishedTurnIdx((prev) => ({
        ...prev,
        [turnIdx]: status === 'Published' ? 'published' : 'draft',
      }));

      if (status === 'Published') {
        showToast(
          `Published to Feed! Notified ${result.inAppCount} in-app/web/APK & ${result.emailCount} email recipients.`,
          'success',
        );
        onPostPublished?.();
      } else {
        showToast('Saved to Draft Review queue.', 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not publish AI post.', 'error');
    } finally {
      setPublishingTurnIdx(null);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border-b md:border border-slate-200 dark:border-slate-800 md:rounded-xl overflow-hidden flex flex-col">
      {/* Chat Header & Multi-Model Selector */}
      <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-accent shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                AI Post Creator Chatbox
              </h2>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                · {readyModelCount}/{models.length || 13} free models ready
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Brainstorm or generate structured Feed posts across free Gemini, Llama, DeepSeek, Qwen, Mistral & GPT models.
            </p>
          </div>
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTurns([]);
                setPublishedTurnIdx({});
              }}
              className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 whitespace-nowrap"
            >
              New Chat
            </button>
          )}
        </div>

        {/* Model + Category + Main Profile Attribution Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <div>
            <label
              htmlFor="ai-chat-model-select"
              className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            >
              Free AI Model
            </label>
            <select
              id="ai-chat-model-select"
              value={selectedModelId}
              onChange={(e) => setSelectedModelId(e.target.value)}
              disabled={loadingModels}
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {loadingModels ? (
                <option value="gemini-helium">Loading free AI models...</option>
              ) : (
                groupedModels.map((group) => (
                  <optgroup key={group.provider} label={group.provider}>
                    {group.items.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} {m.supportsSearch ? '· Web Search' : ''}{' '}
                        {m.available ? '✓ Ready' : `(${m.envSecretName})`}
                      </option>
                    ))}
                  </optgroup>
                ))
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="ai-chat-cat-select"
              className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1"
            >
              Post Category
            </label>
            <select
              id="ai-chat-cat-select"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as FeedCategory)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {FEED_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-1">
            <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Publish Identity
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPostAsMainProfile((v) => !v)}
                className={`flex-1 min-h-[44px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  postAsMainProfile
                    ? 'border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {postAsMainProfile
                    ? `Main: ${resolvedMainProfile?.displayName || profile.displayName}`
                    : 'AI Research Bot'}
                </span>
              </button>
              {isAdmin && postAsMainProfile && staffProfiles.length > 1 && (
                <select
                  aria-label="Choose main profile"
                  value={selectedMainUid}
                  onChange={(e) => setSelectedMainUid(e.target.value)}
                  className="max-w-[130px] min-h-[44px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
                >
                  {staffProfiles.map((s) => (
                    <option key={s.uid} value={s.uid}>
                      {s.displayName} ({s.role})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Active model capability note */}
        {activeModel && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="truncate">
              {activeModel.description}
            </span>
            {activeModel.supportsSearch && (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                <Globe className="w-3 h-3" />
                Live Search
              </span>
            )}
          </div>
        )}

        {modelsError && (
          <p className="text-xs text-rose-600 dark:text-rose-400">{modelsError}</p>
        )}
      </div>

      {/* Conversation Area */}
      <div className="p-4 space-y-4 min-h-[280px] max-h-[540px] overflow-y-auto bg-slate-50/50 dark:bg-slate-950/30">
        {turns.length === 0 ? (
          <div className="space-y-3 py-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 text-center">
              Start with a prompt below or type any marketing idea to draft a Feed post
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {STARTER_PROMPTS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void handleSend(starter, true)}
                  className="min-h-[44px] p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-accent text-left text-xs text-slate-700 dark:text-slate-200 leading-snug transition-colors"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn, idx) => (
            <div
              key={`${turn.role}_${idx}`}
              className={`flex flex-col gap-2 ${
                turn.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[92%] sm:max-w-[84%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-relaxed ${
                  turn.role === 'user'
                    ? 'bg-accent text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                }`}
              >
                {turn.role === 'assistant' && turn.modelLabel && (
                  <p className="text-[11px] font-semibold text-accent mb-1 inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3" />
                    <span>{turn.modelLabel}</span>
                  </p>
                )}
                <p className="whitespace-pre-line break-words">{turn.content}</p>
              </div>

              {/* Extracted Publish-Ready Feed Post Preview Card */}
              {turn.draftPost && (
                <div className="w-full max-w-[96%] sm:max-w-[88%] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Ready to Post as {postAsMainProfile ? resolvedMainProfile?.displayName : 'IGDMA AI Research'}
                    </span>
                    <span className="font-medium text-accent">
                      {turn.draftPost.category} · {turn.draftPost.contentType}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <h4 className="text-[15px] font-bold text-slate-900 dark:text-slate-50 leading-snug">
                      {turn.draftPost.title}
                    </h4>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                      {turn.draftPost.summary}
                    </p>
                    <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed pt-1">
                      {turn.draftPost.body}
                    </p>
                  </div>

                  {turn.draftPost.actionableTakeaway && (
                    <div className="rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 space-y-0.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 inline-flex items-center gap-1">
                        <Lightbulb className="w-3 h-3" />
                        Actionable Takeaway
                      </p>
                      <p className="text-xs text-slate-800 dark:text-slate-100">
                        {turn.draftPost.actionableTakeaway}
                      </p>
                    </div>
                  )}

                  {turn.draftPost.sources && turn.draftPost.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {turn.draftPost.sources.map((src, sIdx) => {
                        const safe = sanitizeCitationUrl(src.url);
                        if (!safe) return null;
                        return (
                          <a
                            key={`${safe}_${sIdx}`}
                            href={safe}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span className="truncate max-w-[180px]">{src.title}</span>
                          </a>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                    {publishedTurnIdx[idx] ? (
                      <span className="min-h-[44px] inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        <Check className="w-4 h-4" />
                        {publishedTurnIdx[idx] === 'published'
                          ? 'Published & Everyone Notified'
                          : 'Saved to Drafts'}
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={publishingTurnIdx !== null}
                          onClick={() =>
                            void handlePublishDraft(
                              idx,
                              turn.draftPost!,
                              turn.modelLabel,
                              'Published',
                            )
                          }
                          className="min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            {publishingTurnIdx === idx
                              ? 'Publishing...'
                              : 'Publish & Notify Everyone'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={publishingTurnIdx !== null}
                          onClick={() =>
                            void handlePublishDraft(
                              idx,
                              turn.draftPost!,
                              turn.modelLabel,
                              'Draft',
                            )
                          }
                          className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                        >
                          Save Draft
                        </button>
                        {onEditInComposer && (
                          <button
                            type="button"
                            onClick={() =>
                              onEditInComposer(
                                turn.draftPost!,
                                turn.modelLabel || selectedModelId,
                                postAsMainProfile,
                              )
                            }
                            className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <FileEdit className="w-3.5 h-3.5" />
                            <span>Edit Post</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-accent" />
            <span>{activeModel?.label || 'AI model'} is thinking...</span>
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Chat Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend(undefined, false);
        }}
        className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
      >
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend(undefined, false);
              }
            }}
            placeholder="Ask any topic or describe the Feed post you want AI to write..."
            className="flex-1 min-w-0 p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none focus:border-accent"
          />
          <div className="flex flex-col sm:flex-row gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!inputText.trim() || sending}
              onClick={() => void handleSend(undefined, true)}
              title="Generate a structured Feed Post from this prompt"
              className="min-h-[44px] px-3 rounded-xl border border-accent/60 bg-accent-soft/60 text-accent hover:bg-accent-soft disabled:opacity-40 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Wand2 className="w-4 h-4" />
              <span className="hidden sm:inline">Draft Post</span>
            </button>
            <button
              type="submit"
              disabled={!inputText.trim() || sending}
              aria-label="Send message to AI"
              className="min-w-[44px] min-h-[44px] px-4 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
