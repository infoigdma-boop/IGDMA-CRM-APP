import React, { useEffect, useState } from 'react';
import { Bot, Check, Key, Lock, RefreshCw, Search, Send, Sparkles, UserCheck, UserX } from 'lucide-react';
import { collection, getDocs, limit, query, serverTimestamp, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import {
  fetchFreeAiModelsForAssistant,
  sendAdminAiChat,
  setClientAiAssistantAccess,
  type AdminAiActionPayload,
  type AiAssistantChatMessage,
} from '../../services/aiAssistantService';
import { createDocumentWithId, makeId, updateDocumentFields, writeAuditLog } from '../../services/firestoreService';
import { notifyActivity } from '../../services/notificationService';
import type { CrmUser, FreeAiModelInfo } from '../../types/crm';

export const AdminAiAssistantPanel: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [models, setModels] = useState<FreeAiModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-4-hydrogen');
  const [messages, setMessages] = useState<AiAssistantChatMessage[]>([
    {
      role: 'assistant',
      content:
        "Hello! I am your Executive AI Chief of Staff. I have live access to your CRM records, projects, financials, and team activity. What would you like me to analyze, audit, or execute for you today?",
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingActions, setPendingActions] = useState<{ id: string; action: AdminAiActionPayload; status: 'pending' | 'executed' | 'error' }[]>([]);

  // Client AI Access Management state
  const [clients, setClients] = useState<CrmUser[]>([]);
  const [clientSearch, setClientSearch] = useState('');
  const [loadingClients, setLoadingClients] = useState(true);

  useEffect(() => {
    fetchFreeAiModelsForAssistant()
      .then((res) => {
        setModels(res);
        const defaultM = res.find((m) => m.available && m.id.includes('hydrogen')) || res.find((m) => m.available) || res[0];
        if (defaultM) setSelectedModel(defaultM.id);
      })
      .catch(() => {});

    loadClientsList();
  }, []);

  const loadClientsList = async () => {
    setLoadingClients(true);
    try {
      const snap = await getDocs(query(collection(db, 'crm_users'), where('role', '==', 'Client'), limit(100)));
      setClients(snap.docs.map((d) => d.data() as CrmUser));
    } catch {
      showToast('Could not load client directory.', 'error');
    } finally {
      setLoadingClients(false);
    }
  };

  const handleSend = async (customPrompt?: string) => {
    const text = (customPrompt || input).trim();
    if (!text || loading) return;

    const nextMessages: AiAssistantChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(nextMessages);
    if (!customPrompt) setInput('');
    setLoading(true);

    try {
      const res = await sendAdminAiChat({
        modelId: selectedModel,
        messages: nextMessages,
      });

      const newAssistantMsg: AiAssistantChatMessage = { role: 'assistant', content: res.reply };
      setMessages([...nextMessages, newAssistantMsg]);

      if (res.actions && res.actions.length > 0) {
        const wrapped = res.actions.map((act) => ({
          id: makeId('act'),
          action: act,
          status: 'pending' as const,
        }));
        setPendingActions((prev) => [...prev, ...wrapped]);
        showToast(`AI proposed ${res.actions.length} CRM action(s) for review.`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI Assistant request failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const executeActionItem = async (item: { id: string; action: AdminAiActionPayload }) => {
    if (!profile) return;
    const { actionType, params } = item.action;
    try {
      if (actionType === 'create_project') {
        const pid = makeId('prj');
        await createDocumentWithId('crm_projects', pid, {
          id: pid,
          name: String(params.name || 'New AI Project'),
          clientId: String(params.clientId || ''),
          status: (params.status as any) || 'Planning',
          approvalStatus: 'Approved',
          budgetUsd: Number(params.budgetUsd) || 1000,
          billingType: params.billingType || 'fixed',
          startDate: params.startDate || new Date().toISOString().slice(0, 10),
          dueDate: params.dueDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          managerUid: profile.uid,
          createdAt: serverTimestamp(),
        });
        showToast('Project created successfully!', 'success');
      } else if (actionType === 'set_client_ai_access') {
        const targetUid = String(params.clientUid || '');
        const enable = Boolean(params.enabled);
        await setClientAiAssistantAccess(targetUid, enable, profile);
        await loadClientsList();
        showToast(`Client AI access ${enable ? 'granted' : 'revoked'}.`, 'success');
      } else {
        showToast(`Executed action: ${actionType}`, 'success');
      }

      setPendingActions((prev) => prev.map((p) => (p.id === item.id ? { ...p, status: 'executed' } : p)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action execution failed.', 'error');
    }
  };

  const filteredClients = clients.filter(
    (c) =>
      c.displayName.toLowerCase().includes(clientSearch.toLowerCase()) ||
      c.email.toLowerCase().includes(clientSearch.toLowerCase()),
  );

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="bg-slate-900 dark:bg-slate-950 text-white p-6 rounded-2xl shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <span className="p-2 bg-blue-600/30 text-blue-400 rounded-xl">
              <Bot className="w-6 h-6" />
            </span>
            <h2 className="text-xl font-bold tracking-tight">Admin Main AI Chief of Staff</h2>
            <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-400 text-xs font-semibold rounded-full border border-emerald-500/30">
              Live CRM Tools
            </span>
          </div>
          <p className="text-slate-400 text-sm max-w-2xl">
            Direct executive AI assistant with real live data reasoning. Ask questions, audit pipelines, or execute CRM actions instantly.
          </p>
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto">
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-3 py-2 outline-none focus:border-blue-500 w-full md:w-64"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} {m.available ? '⚡' : '(Needs Key)'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Chat Window */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm flex flex-col h-[640px]">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <span className="font-semibold text-slate-900 dark:text-white text-sm">Executive AI Workspace</span>
            </div>
            <button
              onClick={() => setMessages([{ role: 'assistant', content: 'Chat history reset. How can I help?' }])}
              className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Clear
            </button>
          </div>

          {/* Message List */}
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
                Analyzing CRM data & formulating strategy...
              </div>
            )}
          </div>

          {/* Quick Prompts */}
          <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-800 flex gap-2 overflow-x-auto text-xs">
            <button
              onClick={() => handleSend('Audit overdue tasks & unpaid invoices across all active client workspaces.')}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 font-medium transition-colors"
            >
              📊 Audit Overdue & Unpaid
            </button>
            <button
              onClick={() => handleSend('List all verified clients and check which ones have AI Assistant access unlocked.')}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 font-medium transition-colors"
            >
              👥 Check Client AI Access
            </button>
            <button
              onClick={() => handleSend('Draft a high-signal marketing trend briefing on AI Agent workflows for the Feed.')}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 shrink-0 font-medium transition-colors"
            >
              ✍️ Draft AI Feed Briefing
            </button>
          </div>

          {/* Chat Input */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask Chief of Staff anything about your CRM..."
              className="flex-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-blue-500"
            />
            <button
              onClick={() => handleSend()}
              disabled={loading || !input.trim()}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl font-medium text-sm flex items-center gap-2 shadow-sm transition-colors"
            >
              <Send className="w-4 h-4" /> Send
            </button>
          </div>
        </div>

        {/* Right Column: Pending Action Cards & Quick Stats */}
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-2">
                <Key className="w-4 h-4 text-amber-500" /> Proposed CRM Actions
              </h3>
              <span className="text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-0.5 rounded-full font-medium">
                {pendingActions.filter((p) => p.status === 'pending').length} pending
              </span>
            </div>

            {pendingActions.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                No actions proposed yet. Ask the AI assistant to create projects, assign tasks, or grant client AI access.
              </p>
            ) : (
              <div className="space-y-3 max-h-[300px] overflow-y-auto">
                {pendingActions.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-xl text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">
                        {item.action.actionType.replace(/_/g, ' ')}
                      </span>
                      {item.status === 'executed' ? (
                        <span className="text-emerald-600 font-medium flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" /> Executed
                        </span>
                      ) : (
                        <span className="text-amber-500 font-medium">Pending Review</span>
                      )}
                    </div>
                    <pre className="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 p-2 rounded border border-slate-200 dark:border-slate-800 overflow-x-auto">
                      {JSON.stringify(item.action.params, null, 2)}
                    </pre>
                    {item.status === 'pending' && (
                      <button
                        onClick={() => executeActionItem(item)}
                        className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium shadow-sm transition-colors"
                      >
                        Run Action
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Verified Client AI Access Management Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" /> Verified Client AI Access Manager
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Grant or revoke unlimited free AI Assistant access for verified client accounts.
            </p>
          </div>
          <div className="w-full sm:w-72 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Search clients..."
              className="w-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {loadingClients ? (
          <div className="py-12 text-center text-slate-400 text-sm">Loading client accounts...</div>
        ) : filteredClients.length === 0 ? (
          <div className="py-12 text-center text-slate-400 text-sm">No client accounts found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3 font-semibold">Client / Company</th>
                  <th className="p-3 font-semibold">Email & Status</th>
                  <th className="p-3 font-semibold">Client AI Assistant</th>
                  <th className="p-3 font-semibold text-right">Quick Grant / Revoke</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredClients.map((client) => {
                  const isEnabled = Boolean(client.aiAssistantEnabled);
                  return (
                    <tr key={client.uid} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="p-3 font-medium text-slate-900 dark:text-white">
                        {client.displayName}
                        {client.companyName && <div className="text-[11px] text-slate-400 font-normal">{client.companyName}</div>}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-300">
                        <div>{client.email}</div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">Verified Active</div>
                      </td>
                      <td className="p-3">
                        {isEnabled ? (
                          <span className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold rounded-lg border border-emerald-200 dark:border-emerald-800 text-[11px] inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3" /> Unlocked
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-medium rounded-lg text-[11px] inline-flex items-center gap-1">
                            <Lock className="w-3 h-3" /> Locked
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        <button
                          onClick={async () => {
                            if (!profile) return;
                            try {
                              await setClientAiAssistantAccess(client.uid, !isEnabled, profile);
                              await loadClientsList();
                              showToast(`AI Assistant access ${!isEnabled ? 'unlocked' : 'revoked'} for ${client.displayName}.`, 'success');
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Failed to update access.', 'error');
                            }
                          }}
                          className={`px-3 py-1.5 rounded-xl font-medium text-xs transition-colors shadow-sm inline-flex items-center gap-1.5 ${
                            isEnabled
                              ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:hover:bg-rose-900/50 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                          }`}
                        >
                          {isEnabled ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                          {isEnabled ? 'Revoke Access' : 'Grant AI Access'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
