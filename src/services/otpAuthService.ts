export type OtpPurpose = 'signup' | 'login';

export interface SendOtpResponse {
  ok: boolean;
  expiresInSeconds?: number;
  smtpConfigured?: boolean;
  error?: string;
}

export interface VerifyOtpResponse {
  ok: boolean;
  verified?: boolean;
  email?: string;
  purpose?: OtpPurpose;
  customToken?: string;
  error?: string;
}

export async function sendEmailOtp(params: {
  email: string;
  purpose: OtpPurpose;
  name?: string;
}): Promise<SendOtpResponse> {
  const res = await fetch('/api/auth/otp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      purpose: params.purpose,
      name: params.name?.trim() || undefined,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as SendOtpResponse;
  if (!res.ok || !data.ok) {
    const err = new Error(data.error || 'Could not send 6-digit verification code.') as Error & {
      smtpConfigured?: boolean;
    };
    err.smtpConfigured = data.smtpConfigured;
    throw err;
  }
  return data;
}

export async function verifyEmailOtp(params: {
  email: string;
  code: string;
  purpose: OtpPurpose;
}): Promise<VerifyOtpResponse> {
  const res = await fetch('/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      code: params.code.replace(/\D+/g, '').slice(0, 6),
      purpose: params.purpose,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as VerifyOtpResponse;
  if (!res.ok || !data.ok || !data.verified) {
    throw new Error(data.error || 'Verification code could not be confirmed.');
  }
  return data;
}
