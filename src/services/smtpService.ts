import { auth } from '../config/firebase';

export interface SmtpStatusResponse {
  ok: boolean;
  configured: boolean;
  missingFields: string[];
  host: string;
  port: number;
  secure: boolean;
  fromName: string;
  fromEmail: string;
  error?: string;
}

export interface SmtpActionResponse {
  ok: boolean;
  message?: string;
  messageId?: string;
  error?: string;
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to access email services.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function getSmtpStatus(): Promise<SmtpStatusResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/smtp/status', { method: 'GET', headers });
  const data = (await res.json()) as SmtpStatusResponse;
  if (!res.ok) {
    throw new Error(data.error || 'Could not check SMTP status.');
  }
  return data;
}

export async function verifySmtpConnection(): Promise<SmtpActionResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/smtp/verify', { method: 'POST', headers });
  const data = (await res.json()) as SmtpActionResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'SMTP verification failed.');
  }
  return data;
}

export async function sendSmtpTestEmail(params: {
  to: string;
  subject?: string;
  message?: string;
  html?: string;
}): Promise<SmtpActionResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/smtp/test', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as SmtpActionResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Could not send test email.');
  }
  return data;
}

export async function sendAgencyEmail(params: {
  to: string;
  subject: string;
  message: string;
  html?: string;
  replyTo?: string;
}): Promise<SmtpActionResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/smtp/send', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as SmtpActionResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Email delivery failed.');
  }
  return data;
}
