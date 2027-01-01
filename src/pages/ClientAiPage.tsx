import React, { useEffect, useState } from 'react';
import { Bot, Check, Lock, RefreshCw, Send, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui/Toast';
import {
  fetchFreeAiModelsForAssistant,
  sendClientAiChat,
  type AiAssistantChatMessage,
  type ClientAiActionPayload,
} from '../services/aiAssistantService';
import { clampStr, createDocumentWithId, makeId, serverTimestamp } from '../services/firestoreService';
import { createChatRoom, sendChatMessage } from '../services/ichatService';
import { submitApprovalRequest } from '../services/approvalService';
import { getEffectiveClientIds } from '../utils/clientScope';
import type { FreeAiModelInfo } from '../types/crm';

export const ClientAiPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [models, setModels] = useState<FreeAiModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-helium');
  const [messages, setMessages] = useState<AiAssistantChatMessage[]>([
    {
      role: 'assistant',
      content:
        "Hello! I am your free Client AI Assistant. I can help you draft new project briefs, create action tasks, write messages to your account team in iChat, and explain your deliverables. What would you like to build today?",
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [actions, setActions] = useState<{ id: string; payload: ClientAiActionPayload; status: 'pending' | 'executed' }[]>([]);

  const isStaff = profile?.role !== 'Client';
  const isEnabled = isStaff || Boolean(profile?.aiAssistantEnabled);

  useEffect(() => {
    if (!isEnabled) return;
    fetchFreeAiModelsForAssistant()
      .then((res) => {
        setModels(res);
        const freeDef = res.find((m) => m.id === 'gemini-helium' || m.id.includes('flash')) || res[0];
        if (freeDef) setSelectedModel(freeDef.id);
      })
      .catch(() => {});
  }, [isEnabled]);

  const handleSend = async (customPrompt?: string) => {
    const text = (customPrompt || input).trim();
    if (!text || loading) return;

    const nextMessages: AiAssistantChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(nextMessages);
    if (!customPrompt) setInput('');
    setLoading(true);

    try {
      const res = await sendClientAiChat({
        modelId: selectedModel,
        messages: nextMessages,
      });

      setMessages([...nextMessages, { role: 'assistant', content: res.reply }]);
      if (res.actions && res.actions.length > 0) {
        const wrapped = res.actions.map((act) => ({
          id: makeId('act'),
          payload: act,
          status: 'pending' as const,
        }));
        setActions((prev) => [...prev, ...wrapped]);
        showToast(`AI created ${res.actions.length} action suggestion(s).`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI Assistant request failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const executeClientAction = async (item: { id: string; payload: ClientAiActionPayload }) => {
    if (!profile) return;
    const { actionType, title, description, budgetUsd, billingCycle, priority, dueDate, messageText } = item.payload;
    const clientIds = getEffectiveClientIds(profile);
    const clientId = clientIds[0] || `cli_${profile.uid}`;

    try {
      if (actionType === 'create_project') {
        const prjId = makeId('prj');
        await createDocumentWithId('crm_projects', prjId, {
          id: prjId,
          name: clampStr(title || 'Client Project Draft', 140),
          clientId,
          status: 'Planning',
          approvalStatus: 'Pending Approval',
          budgetUsd: Number(budgetUsd) || 500,
          billingType: billingCycle || 'one-time',
          startDate: new Date().toISOString().slice(0, 10),
          dueDate: dueDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          managerUid: profile.uid,
          createdAt: serverTimestamp(),
        });

        await submitApprovalRequest({
          type: 'client_project',
          action: 'create_project',
          entityType: 'crm_projects',
          entityId: prjId,
          clientId,
          title: `New Project Request: ${title || 'Client Project'}`,
          summary: description || 'Drafted via Client AI Assistant, waiting for Owner/Admin approval.',
          requester: profile,
          projectName: title,
          clientName: profile.companyName || profile.displayName,
        });

        showToast('Project created and submitted for agency approval!', 'success');
      } else if (actionType === 'create_task') {
        const tskId = makeId('tsk');
        await createDocumentWithId('crm_tasks', tskId, {
          id: tskId,
          projectId: String(item.payload.projectId || ''),
          clientId,
          title: clampStr(title || 'Action Task', 200),
          description: clampStr(description || '', 1000),
          priority: priority || 'Medium',
          status: 'To Do',
          estimatedHours: 0,
          actualHours: 0,
          dueDate: dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          clientApprovalStatus: 'Pending',
          createdBy: profile.uid,
          updatedAt: serverTimestamp(),
        });
        showToast('Action task created successfully!', 'success');
      } else if (actionType === 'send_message') {
        const roomId = await createChatRoom({
          name: `Support · ${profile.displayName}`,
          type: 'client',
          clientId,
          memberUids: [profile.uid],
          createdBy: profile.uid,
        });
        await sendChatMessage({
          roomId,
          senderUid: profile.uid,
          senderName: profile.displayName,
          text: messageText || description || title || 'Hello agency team!',
        });
        showToast('Message sent to iChat successfully!', 'success');
      }

      setActions((prev) => prev.map((a) => (a.id === item.id ? { ...a, status: 'executed' } : a)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not execute action.', 'error');
    }
  };

  if (!isEnabled) {
    return (
      <div className="max-w-2xl mx-auto py-20 px-6 text-center space-y-6">
        <div className="w-16 h-16 bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 rounded-3xl mx-auto flex items-center justify-center shadow-sm">
          <Lock className="w-8 h-8" />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">AI Assistant Access Locked</h2>
          <p className="text-slate-600 dark:text-slate-400 text-sm max-w-md mx-auto leading-relaxed">
            The free Client AI Assistant is currently locked for your verified account. To unlock unlimited AI project drafting, task creation, and team messaging, ask your agency admin to grant access from the Admin Dashboard.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white p-6 rounded-2xl shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="p-2 bg-white/20 rounded-xl shrink-0">
              <Sparkles className="w-6 h-6 text-white" />
            </span>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Client AI Workspace</h1>
            <span className="px-2.5 py-0.5 bg-white/20 text-white text-xs font-semibold rounded-full border border-white/30 whitespace-nowrap">
              Unlimited Free Models
            </span>
          </div>
          <p className="text-blue-100 text-sm max-w-xl">
            Your personal AI helper for drafting projects, planning tasks, and chatting with your agency account team.
          </p>
        </div>
        <div className="w-full md:w-auto min-w-0">
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="w-full md:w-auto min-w-0 max-w-full bg-blue-700/80 border border-blue-500/50 text-white text-xs rounded-xl px-3 py-2.5 outline-none focus:bg-blue-700 truncate"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id} className="bg-slate-900 text-white">
                {m.label} ({m.provider})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Chat Window */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm flex flex-col h-[600px]">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <span className="font-semibold text-slate-900 dark:text-white text-sm">Chat Assistant</span>
            </div>
            <button
              onClick={() => setMessages([{ role: 'assistant', content: 'Chat reset. How can I help?' }])}
              className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Clear
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((m, idx) => (
              <div key={idx} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {m.role === 'assistant' && (
                  <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 font-bold text-xs shadow-sm">
                    AI
                  </div>
                )}
                <div
                  className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-blue-600 text-white rounded-br-none shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-bl-none border border-slate-200 dark:border-slate-700/50'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{m.content}</div>
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex gap-3 items-center text-slate-400 text-sm italic">
                <div className="w-8 h-8 rounded-full bg-blue-600/20 text-blue-500 flex items-center justify-center animate-pulse">
                  <Bot className="w-4 h-4" />
                </div>
                Thinking...
              </div>
            )}
          </div>

          {/* Quick Suggestions */}
          <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-800 flex gap-2 overflow-x-auto text-xs">
            <button
              onClick={() => handleSend('Draft a new growth marketing project request for my brand.')}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 font-medium"
            >
              🚀 Draft New Project
            </button>
            <button
              onClick={() => handleSend('Help me write an actionable task list for this week.')}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 font-medium"
            >
              📋 Plan Weekly Tasks
            </button>
            <button
              onClick={() => handleSend('Draft a support message to ask our account manager for an update.')}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 font-medium"
            >
              💬 Message Account Team
            </button>
          </div>

          {/* Input */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask AI to draft a project, task, or message..."
              className="flex-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
            />
            <button
              onClick={() => handleSend()}
              disabled={loading || !input.trim()}
              className="px-5 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl font-medium text-sm flex items-center gap-2 shadow-sm transition-colors"
            >
              <Send className="w-4 h-4" /> Send
            </button>
          </div>
        </div>

        {/* Action Drafts */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
          <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600" /> Actionable AI Drafts
          </h3>

          {actions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-12 text-center">
              When AI suggests creating a project, task, or message, you can execute it here with one tap.
            </p>
          ) : (
            <div className="space-y-3 max-h-[500px] overflow-y-auto">
              {actions.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-blue-600 uppercase tracking-wide">
                      {item.payload.actionType.replace(/_/g, ' ')}
                    </span>
                    {item.status === 'executed' ? (
                      <span className="text-emerald-600 font-medium flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Executed
                      </span>
                    ) : (
                      <span className="text-amber-500 font-medium">Ready</span>
                    )}
                  </div>
                  <div className="font-medium text-slate-900 dark:text-white">{item.payload.title || item.payload.messageText}</div>
                  {item.payload.description && <div className="text-slate-500 dark:text-slate-400">{item.payload.description}</div>}
                  {item.status === 'pending' && (
                    <button
                      onClick={() => executeClientAction(item)}
                      className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium shadow-sm transition-colors"
                    >
                      {item.payload.actionType === 'create_project'
                        ? 'Submit Project for Approval'
                        : item.payload.actionType === 'create_task'
                        ? 'Create Action Task'
                        : 'Send to iChat'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
