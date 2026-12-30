import { auth, db } from '../config/firebase';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { clampStr, makeId, stripUndefined, writeAuditLog } from './firestoreService';
import { notifyActivity } from './notificationService';
import type { CrmUser, FreeAiModelInfo, ProjectApprovalStatus, ProjectStatus } from '../types/crm';

export interface AiAssistantChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ClientAiActionPayload {
  actionType: 'create_project' | 'create_task' | 'send_message';
  title?: string;
  description?: string;
  projectId?: string;
  budgetUsd?: number;
  billingCycle?: 'one-time' | 'monthly';
  priority?: 'Low' | 'Medium' | 'High' | 'Urgent';
  dueDate?: string;
  messageText?: string;
  roomName?: string;
}

export interface AdminAiActionPayload {
  actionType:
    | 'create_project'
    | 'create_task'
    | 'update_project_status'
    | 'update_task_status'
    | 'create_lead'
    | 'create_deal'
    | 'update_order_status'
    | 'set_client_ai_access'
    | 'publish_feed_post'
    | 'broadcast_notification';
  params: Record<string, unknown>;
}

export async function fetchFreeAiModelsForAssistant(): Promise<FreeAiModelInfo[]> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();
  const res = await fetch('/api/ai-feed/models', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Could not load AI models.');
  const json = (await res.json()) as { ok?: boolean; models?: FreeAiModelInfo[] };
  return json.models || [];
}

export async function sendClientAiChat(params: {
  modelId: string;
  messages: AiAssistantChatMessage[];
}): Promise<{ reply: string; modelLabel: string; actions?: ClientAiActionPayload[] }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();

  const res = await fetch('/api/ai-assistant/client/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    reply?: string;
    modelLabel?: string;
    actions?: ClientAiActionPayload[];
  };

  if (!res.ok || !json.ok || !json.reply) {
    throw new Error(json.error || 'Client AI Assistant request failed.');
  }

  return {
    reply: json.reply,
    modelLabel: json.modelLabel || 'Gemini 4 Flash',
    actions: json.actions || [],
  };
}

export async function sendAdminAiChat(params: {
  modelId: string;
  messages: AiAssistantChatMessage[];
}): Promise<{ reply: string; modelLabel: string; actions?: AdminAiActionPayload[] }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();

  const res = await fetch('/api/ai-assistant/admin/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    reply?: string;
    modelLabel?: string;
    actions?: AdminAiActionPayload[];
  };

  if (!res.ok || !json.ok || !json.reply) {
    throw new Error(json.error || 'Admin Main AI Assistant request failed.');
  }

  return {
    reply: json.reply,
    modelLabel: json.modelLabel || 'Gemini 4 Hydrogen',
    actions: json.actions || [],
  };
}

export async function setClientAiAssistantAccess(
  clientUid: string,
  enabled: boolean,
  actorProfile: CrmUser,
): Promise<void> {
  const ref = doc(db, 'crm_users', clientUid);
  await updateDoc(ref, {
    aiAssistantEnabled: Boolean(enabled),
    aiAssistantGrantedAt: enabled ? serverTimestamp() : null,
    aiAssistantGrantedBy: enabled ? clampStr(actorProfile.email, 200) : null,
    updatedAt: serverTimestamp(),
  });

  await writeAuditLog({
    action: 'SET_CLIENT_AI_ACCESS',
    entityType: 'crm_users',
    entityId: clientUid,
    summary: `${actorProfile.displayName} (${actorProfile.role}) ${enabled ? 'granted' : 'revoked'} Client AI Assistant access for UID ${clientUid}.`,
  });

  if (enabled) {
    const notifId = makeId('ntf');
    await setDoc(doc(db, 'crm_notifications', notifId), {
      id: notifId,
      recipientUid: clientUid,
      title: '✨ AI Assistant Unlocked!',
      body: 'Your agency admin has enabled the free Client AI Assistant for your workspace. You can now use AI to draft projects, action tasks, and message your team instantly!',
      read: false,
      linkTab: 'client_ai',
      category: 'announcement',
      priority: 'important',
      actorUid: actorProfile.uid,
      actorName: clampStr(actorProfile.displayName || 'Agency Leadership', 120),
      createdAt: serverTimestamp(),
    }).catch(() => {});
  }
}
