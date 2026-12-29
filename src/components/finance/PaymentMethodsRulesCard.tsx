import React from 'react';
import {
  Building2,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Globe,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { useToast } from '../ui/Toast';
import { isMethodConfigured } from '../../services/paymentConfigService';
import type { PaymentConfig, PaymentMethod } from '../../types/crm';

interface PaymentMethodsRulesCardProps {
  config: PaymentConfig;
  isOwnerOrAdmin?: boolean;
  onEditSettings?: () => void;
  onPayWithMethod?: (method: PaymentMethod) => void;
  compact?: boolean;
}

export const PaymentMethodsRulesCard: React.FC<PaymentMethodsRulesCardProps> = ({
  config,
  isOwnerOrAdmin = false,
  onEditSettings,
  onPayWithMethod,
  compact = false,
}) => {
  const { showToast } = useToast();
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const copyText = (key: string, value: string, label: string) => {
    if (!value.trim()) return;
    void navigator.clipboard.writeText(value.trim());
    setCopiedKey(key);
    showToast(`${label} copied`, 'success');
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  };

  const CopyBtn: React.FC<{ id: string; value: string; label: string }> = ({ id, value, label }) => {
    if (!value.trim()) return null;
    const copied = copiedKey === id;
    return (
      <button
        type="button"
        onClick={() => copyText(id, value, label)}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    );
  };

  const payoneerReady = isMethodConfigured(config, 'Payoneer');
  const bankReady = isMethodConfigured(config, 'Bank Transfer');
  const visaReady = isMethodConfigured(config, 'Visa Card Transfer');

  return (
    <div className="space-y-4">
      {/* Payment Rules Summary Banner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-accent shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Agency Payment Rules &amp; Dual-Tier Terms
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {config.rules.policySummary}
            </p>
          </div>
          {isOwnerOrAdmin && onEditSettings && (
            <button
              type="button"
              onClick={onEditSettings}
              className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Edit Methods &amp; Rules
            </button>
          )}
        </div>

        {/* Highlighted Rule Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3.5 pt-3.5 border-t border-slate-100 dark:border-slate-800">
          <div className="rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/40 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-1 mb-1">
              <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                Monthly Retainer Services
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-indigo-200 dark:bg-indigo-800 text-indigo-800 dark:text-indigo-200 uppercase">
                Month 1 Split (50 / 50)
              </span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              Month 1: 50% deposit before work begins &amp; 50% after work completion. Following months continue regular monthly retainer.
            </p>
          </div>

          <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-1 mb-1">
              <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                All Other Services &amp; Projects
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-200 dark:bg-emerald-800 text-emerald-800 dark:text-emerald-200 uppercase">
                Full Payment Focus
              </span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              Primary focus on 100% Full Payment for priority scheduling. Optional 50% kickoff deposit / 50% final delivery milestone available.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div>
            <p className="text-[11px] text-slate-500">Default Project Schedule</p>
            <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
              {config.rules.milestonePlan}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500">Kickoff Upfront Deposit</p>
            <p className="font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {config.rules.depositPercent}%
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500">Due &amp; Grace Window</p>
            <p className="font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              Net {config.rules.defaultDueDays}d (+{config.rules.gracePeriodDays}d grace)
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500">Accepted Currencies</p>
            <p className="font-semibold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
              {config.rules.acceptedCurrencies.join(', ')}
            </p>
          </div>
        </div>
      </div>

      {/* Enabled Payment Methods Cards */}
      {!compact && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Payoneer Card */}
          {config.payoneer.enabled && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 flex items-center justify-center">
                      <Globe className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {config.payoneer.label || 'Payoneer'}
                      </h4>
                      <p className="text-[11px] text-slate-500">Global USD / EUR / GBP receiving</p>
                    </div>
                  </div>
                </div>

                {payoneerReady ? (
                  <div className="space-y-2 text-xs">
                    {config.payoneer.accountEmail && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5">
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-500 block">Payoneer Email</span>
                          <span className="font-mono text-slate-900 dark:text-slate-100 truncate block">
                            {config.payoneer.accountEmail}
                          </span>
                        </div>
                        <CopyBtn id="payoneer_email" value={config.payoneer.accountEmail} label="Payoneer email" />
                      </div>
                    )}
                    {config.payoneer.accountHolderName && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        <span className="text-slate-500">Beneficiary:</span> {config.payoneer.accountHolderName}
                      </p>
                    )}
                    {config.payoneer.receivingBankDetails && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-line rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2">
                        {config.payoneer.receivingBankDetails}
                      </p>
                    )}
                    {config.payoneer.paymentLinkUrl.startsWith('https://') && (
                      <a
                        href={config.payoneer.paymentLinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Payoneer Pay Link
                      </a>
                    )}
                    <p className="text-[11px] text-slate-500">{config.payoneer.instructions}</p>
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-lg p-2.5">
                    {isOwnerOrAdmin
                      ? 'Payoneer receiving email/details not added yet. Click "Edit Methods & Rules" to add your Payoneer info.'
                      : 'Payoneer details are being finalized by the agency Owner. Contact billing or choose another active method.'}
                  </p>
                )}
              </div>

              {onPayWithMethod && (
                <button
                  type="button"
                  onClick={() => onPayWithMethod('Payoneer')}
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Submit Payoneer Payment
                </button>
              )}
            </div>
          )}

          {/* Bank Transfer Card */}
          {config.bankTransfer.enabled && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {config.bankTransfer.label || 'Bank Transfer'}
                    </h4>
                    <p className="text-[11px] text-slate-500">Wire / SWIFT / Local deposit</p>
                  </div>
                </div>

                {bankReady ? (
                  <div className="space-y-2 text-xs">
                    {config.bankTransfer.bankName && (
                      <p className="text-[11px] text-slate-700 dark:text-slate-200">
                        <span className="text-slate-500">Bank:</span> {config.bankTransfer.bankName}
                        {config.bankTransfer.bankCountry ? ` (${config.bankTransfer.bankCountry})` : ''}
                      </p>
                    )}
                    {config.bankTransfer.accountHolderName && (
                      <p className="text-[11px] text-slate-700 dark:text-slate-200">
                        <span className="text-slate-500">Account Name:</span> {config.bankTransfer.accountHolderName}
                      </p>
                    )}
                    {config.bankTransfer.accountNumberOrIban && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5">
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-500 block">Account # / IBAN</span>
                          <span className="font-mono text-slate-900 dark:text-slate-100 truncate block">
                            {config.bankTransfer.accountNumberOrIban}
                          </span>
                        </div>
                        <CopyBtn
                          id="bank_acc"
                          value={config.bankTransfer.accountNumberOrIban}
                          label="Account number"
                        />
                      </div>
                    )}
                    {(config.bankTransfer.swiftBic || config.bankTransfer.routingOrBranchCode) && (
                      <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                        {config.bankTransfer.swiftBic && <span>SWIFT: {config.bankTransfer.swiftBic}</span>}
                        {config.bankTransfer.routingOrBranchCode && (
                          <span>Routing/Branch: {config.bankTransfer.routingOrBranchCode}</span>
                        )}
                      </div>
                    )}
                    {config.bankTransfer.bankAddress && (
                      <p className="text-[11px] text-slate-500">{config.bankTransfer.bankAddress}</p>
                    )}
                    <p className="text-[11px] text-slate-500">{config.bankTransfer.instructions}</p>
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-lg p-2.5">
                    {isOwnerOrAdmin
                      ? 'Bank account details not added yet. Click "Edit Methods & Rules" to enter your Bank Name, Account/IBAN & SWIFT.'
                      : 'Bank transfer details are being finalized by the agency Owner.'}
                  </p>
                )}
              </div>

              {onPayWithMethod && (
                <button
                  type="button"
                  onClick={() => onPayWithMethod('Bank Transfer')}
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Submit Bank Transfer Proof
                </button>
              )}
            </div>
          )}

          {/* Visa Card Transfer Card */}
          {config.visaTransfer.enabled && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <CreditCard className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {config.visaTransfer.label || 'Visa Card Transfer'}
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      {config.visaTransfer.issuingBankOrNetwork || 'Visa Direct / Card Transfer'}
                    </p>
                  </div>
                </div>

                {visaReady ? (
                  <div className="space-y-2 text-xs">
                    {config.visaTransfer.recipientName && (
                      <p className="text-[11px] text-slate-700 dark:text-slate-200">
                        <span className="text-slate-500">Recipient:</span> {config.visaTransfer.recipientName}
                      </p>
                    )}
                    {config.visaTransfer.cardMaskOrTag && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5">
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-500 block">Visa Reference / Tag</span>
                          <span className="font-mono text-slate-900 dark:text-slate-100 truncate block">
                            {config.visaTransfer.cardMaskOrTag}
                          </span>
                        </div>
                        <CopyBtn
                          id="visa_tag"
                          value={config.visaTransfer.cardMaskOrTag}
                          label="Visa reference"
                        />
                      </div>
                    )}
                    {config.visaTransfer.paymentLinkUrl.startsWith('https://') && (
                      <a
                        href={config.visaTransfer.paymentLinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Visa Card Payment Link
                      </a>
                    )}
                    <p className="text-[11px] text-slate-500">{config.visaTransfer.instructions}</p>
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-lg p-2.5">
                    {isOwnerOrAdmin
                      ? 'Visa Card Transfer info not added yet. Click "Edit Methods & Rules" to add your masked Visa tag or payment link.'
                      : 'Visa Card Transfer details are being finalized by the agency Owner.'}
                  </p>
                )}
              </div>

              {onPayWithMethod && (
                <button
                  type="button"
                  onClick={() => onPayWithMethod('Visa Card Transfer')}
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Submit Visa Transfer Proof
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
