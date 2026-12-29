import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Globe,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import {
  isMethodConfigured,
  loadPaymentConfig,
  savePaymentConfig,
} from '../../services/paymentConfigService';
import {
  ALL_CURRENCIES,
  DEFAULT_PAYMENT_CONFIG,
  type Currency,
  type PaymentConfig,
  type PaymentMilestonePlan,
} from '../../types/crm';

interface PaymentSettingsPanelProps {
  onSaved?: (config: PaymentConfig) => void;
}

const MILESTONE_PLANS: PaymentMilestonePlan[] = [
  'Full Upfront',
  '50% Upfront / 50% Delivery',
  '30% Upfront / 70% Delivery',
  'Net Terms',
];

export const PaymentSettingsPanel: React.FC<PaymentSettingsPanelProps> = ({ onSaved }) => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const [draft, setDraft] = useState<PaymentConfig>(DEFAULT_PAYMENT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadPaymentConfig()
      .then((cfg) => {
        if (active) setDraft(cfg);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const update = (fn: (prev: PaymentConfig) => PaymentConfig) => {
    setDraft((prev) => fn(prev));
    setDirty(true);
  };

  const toggleCurrency = (c: Currency) => {
    update((prev) => {
      const exists = prev.rules.acceptedCurrencies.includes(c);
      const next = exists
        ? prev.rules.acceptedCurrencies.filter((x) => x !== c)
        : [...prev.rules.acceptedCurrencies, c];
      return {
        ...prev,
        rules: {
          ...prev.rules,
          acceptedCurrencies: next.length > 0 ? next : [c],
        },
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const saved = await savePaymentConfig(draft, profile.email);
      setDraft(saved);
      setDirty(false);
      onSaved?.(saved);
      showToast('Payment methods & rules saved', 'success', 'Visible immediately in Finance and Client Portal.');
    } catch (err) {
      showToast('Could not save payment settings', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
        Loading payment methods and agency rules...
      </div>
    );
  }

  const payoneerReady = isMethodConfigured(draft, 'Payoneer');
  const bankReady = isMethodConfigured(draft, 'Bank Transfer');
  const visaReady = isMethodConfigured(draft, 'Visa Card Transfer');

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
      {/* Summary Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Payment Gateways &amp; Agency Payment Rules
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure your Payoneer, Bank Transfer, and Visa Card Transfer details plus deposit &amp; due-date rules for clients.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2.5 text-[11px]">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                payoneerReady
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
              }`}
            >
              {payoneerReady ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
              Payoneer: {payoneerReady ? 'Configured' : 'Needs Info'}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                bankReady
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
              }`}
            >
              {bankReady ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
              Bank Transfer: {bankReady ? 'Configured' : 'Needs Info'}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                visaReady
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
              }`}
            >
              {visaReady ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
              Visa Card Transfer: {visaReady ? 'Configured' : 'Needs Info'}
            </span>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !dirty}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[40px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold shrink-0 disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : dirty ? 'Save Payment Setup' : 'Saved'}
        </button>
      </div>

      {/* 1. Payoneer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 flex items-center justify-center">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                1. Payoneer
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your Payoneer receiving account email, Global Payment Service details, or Payoneer pay link.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.payoneer.enabled}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, enabled: e.target.checked } }))
              }
              className="w-4 h-4 rounded accent-blue-600"
            />
            Enabled for Clients
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Payoneer Account Email
            </label>
            <input
              type="email"
              maxLength={200}
              placeholder="payments@youragency.com"
              value={draft.payoneer.accountEmail}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, accountEmail: e.target.value } }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Account Holder / Business Name
            </label>
            <input
              type="text"
              maxLength={140}
              placeholder="e.g. IGDMA Digital LLC"
              value={draft.payoneer.accountHolderName}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, accountHolderName: e.target.value } }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Method Display Label
            </label>
            <input
              type="text"
              maxLength={80}
              value={draft.payoneer.label}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, label: e.target.value } }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Payoneer Payment Request Link (Optional HTTPS URL)
            </label>
            <input
              type="url"
              maxLength={500}
              placeholder="https://payoneer.com/..."
              value={draft.payoneer.paymentLinkUrl}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, paymentLinkUrl: e.target.value } }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Payoneer Receiving Account / Global Payment Service Details (USD / EUR / GBP)
            </label>
            <textarea
              rows={2}
              maxLength={600}
              placeholder="Optional: Receiving Bank (e.g. First Century Bank / Citibank), Routing #, Account #, Beneficiary Name..."
              value={draft.payoneer.receivingBankDetails}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, receivingBankDetails: e.target.value } }))
              }
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Client Instructions (Payoneer)
            </label>
            <textarea
              rows={2}
              maxLength={800}
              value={draft.payoneer.instructions}
              onChange={(e) =>
                update((p) => ({ ...p, payoneer: { ...p.payoneer, instructions: e.target.value } }))
              }
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </div>
      </div>

      {/* 2. Bank Transfer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                2. Bank Transfer (Wire / ACH / Local)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Beneficiary bank account, IBAN, SWIFT/BIC, and routing/branch details shown on invoices.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.bankTransfer.enabled}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, enabled: e.target.checked },
                }))
              }
              className="w-4 h-4 rounded accent-blue-600"
            />
            Enabled for Clients
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Account Holder Name
            </label>
            <input
              type="text"
              maxLength={140}
              placeholder="Beneficiary / Company Name"
              value={draft.bankTransfer.accountHolderName}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, accountHolderName: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Bank Name
            </label>
            <input
              type="text"
              maxLength={140}
              placeholder="e.g. City Bank / Chase / Mercury"
              value={draft.bankTransfer.bankName}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, bankName: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Account Number / IBAN
            </label>
            <input
              type="text"
              maxLength={100}
              placeholder="Account # or IBAN"
              value={draft.bankTransfer.accountNumberOrIban}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, accountNumberOrIban: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              SWIFT / BIC Code
            </label>
            <input
              type="text"
              maxLength={40}
              placeholder="e.g. CIBLBDDH"
              value={draft.bankTransfer.swiftBic}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, swiftBic: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Routing / Branch Code
            </label>
            <input
              type="text"
              maxLength={60}
              placeholder="Routing # or Branch code"
              value={draft.bankTransfer.routingOrBranchCode}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, routingOrBranchCode: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Bank Country
            </label>
            <input
              type="text"
              maxLength={80}
              placeholder="e.g. United States / Bangladesh / UK"
              value={draft.bankTransfer.bankCountry}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, bankCountry: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Bank Branch Address (Optional)
            </label>
            <input
              type="text"
              maxLength={300}
              placeholder="Branch street, city, postal code"
              value={draft.bankTransfer.bankAddress}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, bankAddress: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Client Instructions (Bank Transfer)
            </label>
            <textarea
              rows={2}
              maxLength={800}
              value={draft.bankTransfer.instructions}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  bankTransfer: { ...p.bankTransfer, instructions: e.target.value },
                }))
              }
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </div>
      </div>

      {/* 3. Visa Card Transfer */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                3. Visa Card Transfer
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Visa Direct / card transfer recipient reference or hosted payment link.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.visaTransfer.enabled}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  visaTransfer: { ...p.visaTransfer, enabled: e.target.checked },
                }))
              }
              className="w-4 h-4 rounded accent-blue-600"
            />
            Enabled for Clients
          </label>
        </div>

        <div className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/20 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>Security rule:</strong> Never enter a full 16-digit card number, CVV, or PIN. Use only a masked reference (e.g. <span className="font-mono">Visa **** 4821</span>), a Visa Direct alias, or a secure HTTPS payment link.
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Recipient / Cardholder Name
            </label>
            <input
              type="text"
              maxLength={140}
              placeholder="Recipient name on Visa account"
              value={draft.visaTransfer.recipientName}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  visaTransfer: { ...p.visaTransfer, recipientName: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Masked Visa Card Reference / Alias (Last 4 or Tag)
            </label>
            <input
              type="text"
              maxLength={60}
              placeholder="e.g. Visa **** 4821 or @igdma-visa"
              value={draft.visaTransfer.cardMaskOrTag}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  visaTransfer: { ...p.visaTransfer, cardMaskOrTag: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Issuing Bank / Card Network
            </label>
            <input
              type="text"
              maxLength={100}
              placeholder="e.g. Visa Direct / Payoneer Visa"
              value={draft.visaTransfer.issuingBankOrNetwork}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  visaTransfer: { ...p.visaTransfer, issuingBankOrNetwork: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Hosted Visa / Card Payment Link (Optional HTTPS URL)
            </label>
            <input
              type="url"
              maxLength={500}
              placeholder="https://pay.youragency.com/..."
              value={draft.visaTransfer.paymentLinkUrl}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  visaTransfer: { ...p.visaTransfer, paymentLinkUrl: e.target.value },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Client Instructions (Visa Card Transfer)
            </label>
            <textarea
              rows={2}
              maxLength={800}
              value={draft.visaTransfer.instructions}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  visaTransfer: { ...p.visaTransfer, instructions: e.target.value },
                }))
              }
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>
        </div>
      </div>

      {/* 4. Agency Payment Rules */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            4. Agency Payment Rules &amp; Billing Policy
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Enforced defaults across new invoices, service orders, and client checkout submissions.
          </p>
        </div>

        {/* Dual-Tier Payment Policy Visual Helper */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
              <span className="w-2 h-2 rounded-full bg-indigo-600 dark:bg-indigo-400" />
              <span>Monthly Recurring Services</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong>Month 1:</strong> 50% before work starts &amp; 50% after work completion. Following months continue regular monthly retainer.
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" />
              <span>All Other Services &amp; Projects</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong>Focus on Full Payment (100%):</strong> Prioritized queue &amp; instant deliverable release, with 50/50 Milestone option.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default Project Schedule
            </label>
            <select
              value={draft.rules.milestonePlan}
              onChange={(e) => {
                const plan = e.target.value as PaymentMilestonePlan;
                const suggestedDeposit =
                  plan === 'Full Upfront'
                    ? 100
                    : plan === '50% Upfront / 50% Delivery'
                      ? 50
                      : plan === '30% Upfront / 70% Delivery'
                        ? 30
                        : 0;
                update((p) => ({
                  ...p,
                  rules: {
                    ...p.rules,
                    milestonePlan: plan,
                    depositPercent: suggestedDeposit,
                  },
                }));
              }}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {MILESTONE_PLANS.map((pl) => (
                <option key={pl} value={pl}>
                  {pl}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Upfront Deposit (%)
            </label>
            <input
              type="number"
              min={0}
              max={100}
              value={draft.rules.depositPercent}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: {
                    ...p.rules,
                    depositPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                  },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default Invoice Due Days
            </label>
            <input
              type="number"
              min={1}
              max={120}
              value={draft.rules.defaultDueDays}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: {
                    ...p.rules,
                    defaultDueDays: Math.max(1, Math.min(120, Number(e.target.value) || 7)),
                  },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Grace Period (Days)
            </label>
            <input
              type="number"
              min={0}
              max={60}
              value={draft.rules.gracePeriodDays}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: {
                    ...p.rules,
                    gracePeriodDays: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                  },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Late Fee (% after grace)
            </label>
            <input
              type="number"
              min={0}
              max={50}
              step="0.5"
              value={draft.rules.lateFeePercent}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: {
                    ...p.rules,
                    lateFeePercent: Math.max(0, Math.min(50, Number(e.target.value) || 0)),
                  },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Minimum Payment (USD)
            </label>
            <input
              type="number"
              min={0}
              value={draft.rules.minimumPaymentUsd}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: {
                    ...p.rules,
                    minimumPaymentUsd: Math.max(0, Number(e.target.value) || 0),
                  },
                }))
              }
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            Accepted Currencies
          </label>
          <div className="flex flex-wrap gap-2">
            {ALL_CURRENCIES.map((cur) => {
              const checked = draft.rules.acceptedCurrencies.includes(cur);
              return (
                <button
                  key={cur}
                  type="button"
                  onClick={() => toggleCurrency(cur)}
                  className={`px-3 h-8 rounded-lg border text-xs font-medium transition-colors ${
                    checked
                      ? 'bg-accent-soft border-accent text-accent'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {cur}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.rules.requireProofVerification}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: { ...p.rules, requireProofVerification: e.target.checked },
                }))
              }
              className="w-4 h-4 mt-0.5 rounded accent-blue-600"
            />
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Verify Client Payment Proofs
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Client submissions stay in Pending Verification until Owner, Admin, or Finance approves.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.rules.autoCreateInvoiceOnOrder}
              onChange={(e) =>
                update((p) => ({
                  ...p,
                  rules: { ...p.rules, autoCreateInvoiceOnOrder: e.target.checked },
                }))
              }
              className="w-4 h-4 mt-0.5 rounded accent-blue-600"
            />
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Show Payment Rules on Orders
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Display upfront deposit &amp; payment options clearly during service checkout and order tracking.
              </p>
            </div>
          </label>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Client-Facing Payment Rules &amp; Terms Summary
          </label>
          <textarea
            rows={3}
            maxLength={1200}
            value={draft.rules.policySummary}
            onChange={(e) =>
              update((p) => ({
                ...p,
                rules: { ...p.rules, policySummary: e.target.value },
              }))
            }
            className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
          />
        </div>
      </div>
    </form>
  );
};
