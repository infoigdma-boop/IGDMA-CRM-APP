import {
  clampStr,
  createDocumentWithId,
  getDocumentById,
  serverTimestamp,
  writeAuditLog,
} from './firestoreService';
import {
  ALL_CURRENCIES,
  DEFAULT_PAYMENT_CONFIG,
  type AgencyPaymentRules,
  type BillingCycle,
  type Currency,
  type PaymentConfig,
  type PaymentMethod,
  type PaymentMilestonePlan,
  type ServicePaymentOption,
} from '../types/crm';

const VALID_PLANS: PaymentMilestonePlan[] = [
  'Full Upfront',
  '50% Upfront / 50% Delivery',
  '30% Upfront / 70% Delivery',
  'Net Terms',
];

export function normalizePaymentConfig(raw?: Partial<PaymentConfig> | null): PaymentConfig {
  const base = DEFAULT_PAYMENT_CONFIG;
  if (!raw || typeof raw !== 'object') return base;

  const p = raw.payoneer ?? base.payoneer;
  const b = raw.bankTransfer ?? base.bankTransfer;
  const v = raw.visaTransfer ?? base.visaTransfer;
  const r = raw.rules ?? base.rules;

  const acceptedCurrencies = Array.isArray(r.acceptedCurrencies)
    ? r.acceptedCurrencies.filter((c): c is Currency => ALL_CURRENCIES.includes(c as Currency))
    : base.rules.acceptedCurrencies;

  return {
    payoneer: {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : base.payoneer.enabled,
      label: clampStr(p.label || base.payoneer.label, 80),
      accountEmail: clampStr(p.accountEmail || '', 200),
      accountHolderName: clampStr(p.accountHolderName || '', 140),
      receivingBankDetails: clampStr(p.receivingBankDetails || '', 600),
      paymentLinkUrl: clampStr(p.paymentLinkUrl || '', 500),
      instructions: clampStr(p.instructions || base.payoneer.instructions, 800),
    },
    bankTransfer: {
      enabled: typeof b.enabled === 'boolean' ? b.enabled : base.bankTransfer.enabled,
      label: clampStr(b.label || base.bankTransfer.label, 80),
      accountHolderName: clampStr(b.accountHolderName || '', 140),
      bankName: clampStr(b.bankName || '', 140),
      accountNumberOrIban: clampStr(b.accountNumberOrIban || '', 100),
      swiftBic: clampStr(b.swiftBic || '', 40),
      routingOrBranchCode: clampStr(b.routingOrBranchCode || '', 60),
      bankCountry: clampStr(b.bankCountry || '', 80),
      bankAddress: clampStr(b.bankAddress || '', 300),
      instructions: clampStr(b.instructions || base.bankTransfer.instructions, 800),
    },
    visaTransfer: {
      enabled: typeof v.enabled === 'boolean' ? v.enabled : base.visaTransfer.enabled,
      label: clampStr(v.label || base.visaTransfer.label, 80),
      recipientName: clampStr(v.recipientName || '', 140),
      cardMaskOrTag: clampStr(v.cardMaskOrTag || '', 60),
      issuingBankOrNetwork: clampStr(v.issuingBankOrNetwork || base.visaTransfer.issuingBankOrNetwork, 100),
      paymentLinkUrl: clampStr(v.paymentLinkUrl || '', 500),
      instructions: clampStr(v.instructions || base.visaTransfer.instructions, 800),
    },
    rules: {
      milestonePlan: VALID_PLANS.includes(r.milestonePlan) ? r.milestonePlan : base.rules.milestonePlan,
      depositPercent: Math.max(0, Math.min(100, Number(r.depositPercent ?? base.rules.depositPercent) || 0)),
      defaultDueDays: Math.max(1, Math.min(120, Math.round(Number(r.defaultDueDays ?? base.rules.defaultDueDays) || 7))),
      gracePeriodDays: Math.max(0, Math.min(60, Math.round(Number(r.gracePeriodDays ?? base.rules.gracePeriodDays) || 0))),
      lateFeePercent: Math.max(0, Math.min(50, Number(r.lateFeePercent ?? base.rules.lateFeePercent) || 0)),
      minimumPaymentUsd: Math.max(0, Number(r.minimumPaymentUsd ?? base.rules.minimumPaymentUsd) || 0),
      requireProofVerification:
        typeof r.requireProofVerification === 'boolean'
          ? r.requireProofVerification
          : base.rules.requireProofVerification,
      autoCreateInvoiceOnOrder:
        typeof r.autoCreateInvoiceOnOrder === 'boolean'
          ? r.autoCreateInvoiceOnOrder
          : base.rules.autoCreateInvoiceOnOrder,
      acceptedCurrencies: acceptedCurrencies.length > 0 ? acceptedCurrencies : base.rules.acceptedCurrencies,
      policySummary: clampStr(r.policySummary || base.rules.policySummary, 1200),
    },
    updatedAt: raw.updatedAt ?? null,
    updatedBy: raw.updatedBy,
  };
}

export async function loadPaymentConfig(): Promise<PaymentConfig> {
  try {
    const doc = await getDocumentById<PaymentConfig>('crm_settings', 'payment_config');
    return normalizePaymentConfig(doc);
  } catch {
    return DEFAULT_PAYMENT_CONFIG;
  }
}

export async function savePaymentConfig(
  draft: PaymentConfig,
  actorEmail: string,
): Promise<PaymentConfig> {
  const clean = normalizePaymentConfig(draft);
  const payload = {
    payoneer: clean.payoneer,
    bankTransfer: clean.bankTransfer,
    visaTransfer: clean.visaTransfer,
    rules: clean.rules,
    updatedAt: serverTimestamp(),
    updatedBy: clampStr(actorEmail, 200),
  };

  await createDocumentWithId('crm_settings', 'payment_config', payload);
  await writeAuditLog({
    action: 'UPDATE_PAYMENT_CONFIG',
    entityType: 'crm_settings',
    entityId: 'payment_config',
    summary: `Updated agency payment methods (Payoneer: ${clean.payoneer.enabled ? 'On' : 'Off'}, Bank: ${clean.bankTransfer.enabled ? 'On' : 'Off'}, Visa: ${clean.visaTransfer.enabled ? 'On' : 'Off'}) and payment rules (${clean.rules.milestonePlan}).`,
  });
  return clean;
}

export function isMethodConfigured(config: PaymentConfig, method: PaymentMethod): boolean {
  if (method === 'Payoneer') {
    return Boolean(
      config.payoneer.accountEmail.trim() ||
        config.payoneer.receivingBankDetails.trim() ||
        config.payoneer.paymentLinkUrl.trim(),
    );
  }
  if (method === 'Bank Transfer') {
    return Boolean(
      config.bankTransfer.bankName.trim() &&
        (config.bankTransfer.accountNumberOrIban.trim() || config.bankTransfer.swiftBic.trim()),
    );
  }
  if (method === 'Visa Card Transfer') {
    return Boolean(
      config.visaTransfer.cardMaskOrTag.trim() ||
        config.visaTransfer.paymentLinkUrl.trim() ||
        config.visaTransfer.recipientName.trim(),
    );
  }
  return false;
}

export function getEnabledAgencyMethods(config: PaymentConfig): PaymentMethod[] {
  const list: PaymentMethod[] = [];
  if (config.payoneer.enabled) list.push('Payoneer');
  if (config.bankTransfer.enabled) list.push('Bank Transfer');
  if (config.visaTransfer.enabled) list.push('Visa Card Transfer');
  return list.length > 0 ? list : ['Payoneer', 'Bank Transfer', 'Visa Card Transfer'];
}

export function calculateOrderDeposit(
  billingCycle: BillingCycle,
  totalPrice: number,
  option: ServicePaymentOption = 'full',
  rules?: AgencyPaymentRules,
): {
  depositAmount: number;
  remainingAmount: number;
  depositPercent: number;
  planLabel: string;
  ruleExplanation: string;
} {
  const safeTotal = Math.max(0, Number(totalPrice) || 0);

  // 1. Monthly based services: First month is 50% before work and 50% after work
  if (billingCycle === 'monthly') {
    const depositAmount = Math.round(safeTotal * 0.5 * 100) / 100;
    const remainingAmount = Math.round((safeTotal - depositAmount) * 100) / 100;
    return {
      depositAmount,
      remainingAmount,
      depositPercent: 50,
      planLabel: 'Month 1: 50% Before Work & 50% After Work',
      ruleExplanation:
        'Monthly Retainer Rule: For the 1st month, 50% is due before work to begin, and 50% is due after work completion. Subsequent months are billed as a standard monthly retainer.',
    };
  }

  // 2. All other services (one-time / fixed packages / quarterly):
  // Focus on Full Payment (100%), with optional milestone payment (50% upfront / 50% delivery)
  if (option === 'milestone') {
    const depositPercent =
      rules?.depositPercent && rules.depositPercent > 0 && rules.depositPercent < 100
        ? rules.depositPercent
        : 50;
    const depositAmount = Math.round(safeTotal * (depositPercent / 100) * 100) / 100;
    const remainingAmount = Math.round((safeTotal - depositAmount) * 100) / 100;
    return {
      depositAmount,
      remainingAmount,
      depositPercent,
      planLabel: `Milestone Payment (${depositPercent}% Deposit / ${100 - depositPercent}% Final Delivery)`,
      ruleExplanation: `${depositPercent}% kickoff deposit before work begins, with remaining ${100 - depositPercent}% due upon final deliverable handoff.`,
    };
  }

  // Default & Focused: Full Payment (100% Upfront)
  return {
    depositAmount: safeTotal,
    remainingAmount: 0,
    depositPercent: 100,
    planLabel: 'Full Payment (Recommended — 100% Upfront)',
    ruleExplanation:
      'Full upfront payment prioritized to secure instant team scheduling, priority kickoff, and instant deliverable release.',
  };
}

