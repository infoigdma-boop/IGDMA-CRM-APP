import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { getCategoryVisual } from '../../config/serviceMarketplace';
import {
  calculateOrderDeposit,
  getEnabledAgencyMethods,
} from '../../services/paymentConfigService';
import {
  DEFAULT_PAYMENT_CONFIG,
  type CrmClient,
  type CrmService,
  type CrmServiceTemplate,
  type PaymentConfig,
  type ServicePackageTier,
  type ServicePaymentOption,
} from '../../types/crm';

interface ServiceDetailModalProps {
  open: boolean;
  service: CrmService | null;
  template?: CrmServiceTemplate | null;
  clients: CrmClient[];
  paymentConfig?: PaymentConfig;
  isStaff: boolean;
  canOrderProject: boolean;
  onClose: () => void;
  onOrder: (payload: {
    service: CrmService;
    selectedPackage?: ServicePackageTier;
    clientId: string;
    projectName: string;
    requirements?: string;
    priceUsd: number;
    deliveryDays: number;
    spawnTemplate: boolean;
  }) => Promise<void>;
}

const BILLING_LABEL: Record<string, string> = {
  'one-time': 'one-time',
  monthly: '/ month',
  quarterly: '/ quarter',
};

export const ServiceDetailModal: React.FC<ServiceDetailModalProps> = ({
  open,
  service,
  template,
  clients,
  paymentConfig,
  isStaff,
  canOrderProject,
  onClose,
  onOrder,
}) => {
  const [selectedTierIdx, setSelectedTierIdx] = useState(0);
  const [clientId, setClientId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [requirements, setRequirements] = useState('');
  const [spawnTemplate, setSpawnTemplate] = useState(true);
  const [ordering, setOrdering] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);
  const [paymentOption, setPaymentOption] = useState<ServicePaymentOption>('full');

  useEffect(() => {
    if (!service) return;
    setSelectedTierIdx(service.packages && service.packages.length > 1 ? 1 : 0);
    setClientId(clients[0]?.id || '');
    setProjectName(service.name);
    setRequirements('');
    setSpawnTemplate(isStaff && Boolean(template?.tasks?.length));
    setImgBroken(false);
    setPaymentOption('full');
  }, [service, clients, isStaff, template]);

  if (!service) return null;

  const hasPackages = Array.isArray(service.packages) && service.packages.length > 0;
  const activePkg = hasPackages ? service.packages![selectedTierIdx] ?? service.packages![0] : undefined;
  const displayPrice = activePkg ? activePkg.priceUsd : service.defaultRateUsd;
  const displayDays = activePkg ? activePkg.deliveryDays : service.deliveryDays ?? 7;
  const displayRevisions = activePkg ? activePkg.revisions : service.revisions || 'Standard';
  const visual = getCategoryVisual(service.category);

  const depositCalc = calculateOrderDeposit(
    service.billingCycle,
    displayPrice,
    paymentOption,
    paymentConfig?.rules,
  );

  const handleSubmitOrder = async () => {
    if (!projectName.trim()) return;
    if (isStaff && !clientId) return;
    setOrdering(true);
    try {
      const paymentPlanNote =
        service.billingCycle === 'monthly'
          ? `[Payment Rule]: Monthly Retainer — Month 1: 50% before work kickoff ($${depositCalc.depositAmount.toLocaleString()}) & 50% after work completion ($${depositCalc.remainingAmount.toLocaleString()}). Subsequent months billed as standard monthly retainer.`
          : paymentOption === 'full'
            ? `[Payment Rule]: Full Upfront Payment (100% Focused — $${displayPrice.toLocaleString()}) for priority delivery & instant deliverable handoff.`
            : `[Payment Rule]: Milestone Payment (${depositCalc.depositPercent}% Kickoff Deposit — $${depositCalc.depositAmount.toLocaleString()} / ${100 - depositCalc.depositPercent}% Final Delivery — $${depositCalc.remainingAmount.toLocaleString()}).`;

      const finalRequirements = requirements.trim()
        ? `${requirements.trim()}\n\n${paymentPlanNote}`
        : paymentPlanNote;

      await onOrder({
        service,
        selectedPackage: activePkg,
        clientId,
        projectName: projectName.trim(),
        requirements: finalRequirements,
        priceUsd: displayPrice,
        deliveryDays: displayDays,
        spawnTemplate: isStaff && spawnTemplate,
      });
      onClose();
    } finally {
      setOrdering(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={service.name}
      description={`${service.category} · ${service.billingCycle === 'one-time' ? 'Fixed Project' : `${service.billingCycle.charAt(0).toUpperCase()}${service.billingCycle.slice(1)} Retainer`}`}
    >
      <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-5">
        {/* Left column: Visual overview, description & deliverables */}
        <div className="space-y-4">
          {service.coverImageUrl && !imgBroken ? (
            <img
              src={service.coverImageUrl}
              alt={service.name}
              onError={() => setImgBroken(true)}
              className="w-full h-48 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
            />
          ) : (
            <div className={`w-full h-40 rounded-xl bg-gradient-to-br ${visual.bg} border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`inline-flex items-center px-2.5 py-1 rounded-md border text-[11px] font-medium ${visual.badge}`}>
                  {service.category}
                </span>
                {service.featured && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    <Sparkles className="w-3.5 h-3.5" />
                    Featured
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                {service.tagline || service.description}
              </p>
            </div>
          )}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
              About This Service
            </h4>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {service.description}
            </p>
          </div>

          {service.deliverables && service.deliverables.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                What&apos;s Included
              </h4>
              <ul className="space-y-1.5">
                {service.deliverables.map((item, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {service.tags && service.tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
              {service.tags.map((tag, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {isStaff && template && template.tasks.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-1.5">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Linked Task Blueprint ({template.tasks.length} tasks)
              </p>
              <ul className="space-y-1">
                {template.tasks.slice(0, 5).map((t, idx) => (
                  <li key={idx} className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center justify-between gap-2">
                    <span className="truncate">• {t.title}</span>
                    <span className="font-mono shrink-0">{t.estimatedHours}h</span>
                  </li>
                ))}
                {template.tasks.length > 5 && (
                  <li className="text-[11px] text-slate-400">+{template.tasks.length - 5} more tasks</li>
                )}
              </ul>
            </div>
          )}
        </div>

        {/* Right column: Fiverr/Upwork-style Package Selector & Order Card */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 overflow-hidden flex flex-col self-start">
          {hasPackages && (
            <div
              className={`grid border-b border-slate-200 dark:border-slate-800 ${
                service.packages!.length === 1
                  ? 'grid-cols-1'
                  : service.packages!.length === 2
                    ? 'grid-cols-2'
                    : 'grid-cols-3'
              }`}
            >
              {service.packages!.map((pkg, idx) => {
                const active = idx === selectedTierIdx;
                return (
                  <button
                    key={pkg.tier}
                    type="button"
                    onClick={() => setSelectedTierIdx(idx)}
                    className={`py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                      active
                        ? 'border-accent text-accent bg-accent-soft/40'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {pkg.tier}
                  </button>
                );
              })}
            </div>
          )}

          <div className="p-4 space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {activePkg ? activePkg.name : service.name}
              </p>
              <div className="text-right shrink-0">
                <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  ${displayPrice.toLocaleString()}
                </span>
                <span className="text-[11px] text-slate-500 ml-1">
                  {BILLING_LABEL[service.billingCycle] || ''}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {activePkg ? activePkg.summary : service.tagline || service.description}
            </p>

            <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-300 pt-1">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {displayDays > 0 ? `${displayDays}-day delivery` : 'Ongoing delivery'}
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
                {displayRevisions}
              </span>
            </div>

            {activePkg && activePkg.features.length > 0 && (
              <ul className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {activePkg.features.map((f, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            )}

            {canOrderProject && (clients.length > 0 || !isStaff) ? (
              <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Project Name
                  </label>
                  <input
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="Project title"
                    className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                {clients.length > 0 ? (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Client Account
                    </label>
                    <select
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2">
                    Your personal client workspace will be created automatically with this order.
                  </p>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Order Brief / Requirements (optional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={requirements}
                    onChange={(e) => setRequirements(e.target.value)}
                    placeholder="Target URLs, brand guidelines, KPI goals, or kickoff notes..."
                    className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                {isStaff && template && template.tasks.length > 0 && (
                  <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={spawnTemplate}
                      onChange={(e) => setSpawnTemplate(e.target.checked)}
                      className="rounded border-slate-300 accent-accent"
                    />
                    Auto-create {template.tasks.length} starter tasks from blueprint
                  </label>
                )}
                {/* Payment Policy Breakdown: Monthly 50/50 vs Other Services Full / Milestone */}
                {service.billingCycle === 'monthly' ? (
                  <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-indigo-950 dark:text-indigo-200 font-semibold text-xs">
                      <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span>Monthly Service Payment Rule (Month 1 Split)</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-white/90 dark:bg-slate-900/90 p-2 border border-indigo-100 dark:border-indigo-900/40">
                        <span className="text-[10px] text-slate-500 block uppercase tracking-wider font-semibold">
                          1st Month Kickoff (50%)
                        </span>
                        <span className="font-bold font-mono text-slate-900 dark:text-slate-100 text-sm">
                          ${depositCalc.depositAmount.toLocaleString()}
                        </span>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          Due before work starts
                        </span>
                      </div>
                      <div className="rounded-lg bg-white/90 dark:bg-slate-900/90 p-2 border border-indigo-100 dark:border-indigo-900/40">
                        <span className="text-[10px] text-slate-500 block uppercase tracking-wider font-semibold">
                          1st Month Completion (50%)
                        </span>
                        <span className="font-bold font-mono text-slate-900 dark:text-slate-100 text-sm">
                          ${depositCalc.remainingAmount.toLocaleString()}
                        </span>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          Due after work delivered
                        </span>
                      </div>
                    </div>
                    <p className="text-[10.5px] text-slate-600 dark:text-slate-400 leading-snug">
                      Subsequent months are billed as standard monthly retainers. Accepted via {getEnabledAgencyMethods(paymentConfig || DEFAULT_PAYMENT_CONFIG).join(', ')}.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        Payment Option
                      </label>
                      <span className="text-[10px] text-slate-500">
                        {getEnabledAgencyMethods(paymentConfig || DEFAULT_PAYMENT_CONFIG).join(' · ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {/* Option A: Full Payment (Primary Focus & Recommended) */}
                      <button
                        type="button"
                        onClick={() => setPaymentOption('full')}
                        className={`p-2.5 rounded-lg border text-left transition-all relative ${
                          paymentOption === 'full'
                            ? 'border-accent bg-accent-soft/30 ring-1 ring-accent'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <span className="inline-block px-1.5 py-0.5 rounded bg-accent text-white text-[9px] font-bold uppercase tracking-wider mb-1">
                          Recommended · Full Focus
                        </span>
                        <div className="flex items-center justify-between gap-1">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Full Payment (100%)
                          </p>
                          <span className="text-xs font-bold font-mono text-slate-900 dark:text-slate-100">
                            ${displayPrice.toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          100% upfront · Priority queue &amp; instant deliverable release
                        </p>
                      </button>

                      {/* Option B: Milestone Payment */}
                      <button
                        type="button"
                        onClick={() => setPaymentOption('milestone')}
                        className={`p-2.5 rounded-lg border text-left transition-all ${
                          paymentOption === 'milestone'
                            ? 'border-accent bg-accent-soft/30 ring-1 ring-accent'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[9px] font-bold uppercase tracking-wider mb-1">
                          Milestone Split
                        </span>
                        <div className="flex items-center justify-between gap-1">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            50% Deposit / 50% Done
                          </p>
                          <span className="text-xs font-bold font-mono text-slate-900 dark:text-slate-100">
                            ${depositCalc.depositAmount.toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          50% kickoff deposit · 50% upon final delivery review
                        </p>
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={ordering || (isStaff && !clientId) || !projectName.trim()}
                  onClick={() => void handleSubmitOrder()}
                  className="w-full h-10 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
                >
                  <Rocket className="w-4 h-4" />
                  {ordering
                    ? 'Launching...'
                    : service.billingCycle === 'monthly'
                      ? (isStaff
                          ? `Launch Retainer ($${depositCalc.depositAmount.toLocaleString()} 1st Mo. Deposit)`
                          : `Order Retainer ($${depositCalc.depositAmount.toLocaleString()} 1st Mo. Deposit)`)
                      : paymentOption === 'full'
                        ? (isStaff
                            ? `Launch Project ($${displayPrice.toLocaleString()} Full Payment)`
                            : `Order Service ($${displayPrice.toLocaleString()} Full Payment)`)
                        : (isStaff
                            ? `Launch Project ($${depositCalc.depositAmount.toLocaleString()} 50% Deposit)`
                            : `Order Service ($${depositCalc.depositAmount.toLocaleString()} 50% Deposit)`)}
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                Contact your account manager to launch this service package.
              </p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};
