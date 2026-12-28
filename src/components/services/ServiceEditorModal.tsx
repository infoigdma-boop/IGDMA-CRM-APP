import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import type {
  BillingCycle,
  CrmService,
  PackageTierName,
  ServicePackageTier,
} from '../../types/crm';

interface ServiceEditorModalProps {
  open: boolean;
  service: CrmService | null;
  onClose: () => void;
  onSave: (service: CrmService) => Promise<void>;
}

const BILLING_CYCLES: BillingCycle[] = ['one-time', 'monthly', 'quarterly'];
const DEFAULT_CATEGORIES = [
  'SEO',
  'Paid Ads',
  'Web & Dev',
  'Social Media',
  'E-commerce',
  'Design',
  'Analytics',
  'Email',
  'Content',
  'Strategy',
];

const TIER_ORDER: PackageTierName[] = ['Basic', 'Standard', 'Pro'];

interface PackageDraft {
  tier: PackageTierName;
  name: string;
  priceUsd: string;
  deliveryDays: string;
  revisions: string;
  summary: string;
  featuresText: string;
}

function makeDefaultPackageDrafts(basePrice: number): PackageDraft[] {
  return [
    {
      tier: 'Basic',
      name: 'Starter',
      priceUsd: String(basePrice),
      deliveryDays: '5',
      revisions: '1 revision',
      summary: 'Essential scope to get started quickly.',
      featuresText: '',
    },
    {
      tier: 'Standard',
      name: 'Growth',
      priceUsd: String(Math.round(basePrice * 1.8)),
      deliveryDays: '7',
      revisions: '2 revisions',
      summary: 'Recommended package with full deliverables.',
      featuresText: '',
    },
    {
      tier: 'Pro',
      name: 'Scale',
      priceUsd: String(Math.round(basePrice * 3)),
      deliveryDays: '14',
      revisions: 'Unlimited',
      summary: 'End-to-end execution with priority support.',
      featuresText: '',
    },
  ];
}

export const ServiceEditorModal: React.FC<ServiceEditorModalProps> = ({
  open,
  service,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('SEO');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [defaultRateUsd, setDefaultRateUsd] = useState('1200');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('one-time');
  const [deliveryDays, setDeliveryDays] = useState('7');
  const [revisions, setRevisions] = useState('2 revisions');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [deliverablesText, setDeliverablesText] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [active, setActive] = useState(true);
  const [featured, setFeatured] = useState(false);

  const [usePackages, setUsePackages] = useState(false);
  const [pkgDrafts, setPkgDrafts] = useState<PackageDraft[]>(() => makeDefaultPackageDrafts(1000));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!service || !open) return;
    setName(service.name || '');
    setCategory(service.category || 'SEO');
    setTagline(service.tagline || '');
    setDescription(service.description || '');
    setDefaultRateUsd(String(service.defaultRateUsd ?? 1000));
    setBillingCycle(service.billingCycle || 'one-time');
    setDeliveryDays(String(service.deliveryDays ?? 7));
    setRevisions(service.revisions || '2 revisions');
    setCoverImageUrl(service.coverImageUrl || '');
    setDeliverablesText((service.deliverables || []).join('\n'));
    setTagsText((service.tags || []).join(', '));
    setActive(service.active !== false);
    setFeatured(Boolean(service.featured));

    if (service.packages && service.packages.length > 0) {
      setUsePackages(true);
      const map = new Map(service.packages.map((p) => [p.tier, p]));
      const defaults = makeDefaultPackageDrafts(service.defaultRateUsd || 1000);
      setPkgDrafts(
        TIER_ORDER.map((tier, idx) => {
          const found = map.get(tier);
          if (!found) return defaults[idx];
          return {
            tier,
            name: found.name,
            priceUsd: String(found.priceUsd),
            deliveryDays: String(found.deliveryDays),
            revisions: found.revisions,
            summary: found.summary,
            featuresText: (found.features || []).join('\n'),
          };
        })
      );
    } else {
      setUsePackages(false);
      setPkgDrafts(makeDefaultPackageDrafts(service.defaultRateUsd || 1000));
    }
  }, [service, open]);

  if (!service) return null;

  const updatePkg = (idx: number, patch: Partial<PackageDraft>) => {
    setPkgDrafts((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const deliverables = deliverablesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 15);
      const tags = tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10);

      let packages: ServicePackageTier[] | undefined;
      if (usePackages) {
        packages = pkgDrafts.map((d) => ({
          tier: d.tier,
          name: d.name.trim().slice(0, 60) || d.tier,
          priceUsd: Math.max(0, Number(d.priceUsd) || 0),
          deliveryDays: Math.max(0, Math.min(365, Number(d.deliveryDays) || 0)),
          revisions: d.revisions.trim().slice(0, 40) || 'Standard',
          summary: d.summary.trim().slice(0, 200),
          features: d.featuresText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 10),
        }));
      }

      const trimmedCover = coverImageUrl.trim();
      const safeCover = trimmedCover && trimmedCover.startsWith('https://') ? trimmedCover.slice(0, 500) : '';

      const baseRate = usePackages && packages?.length
        ? Math.min(...packages.map((p) => p.priceUsd))
        : Math.max(0, Number(defaultRateUsd) || 0);

      const next: CrmService = {
        id: service.id,
        name: name.trim().slice(0, 140),
        category: category.trim().slice(0, 80) || 'General',
        defaultRateUsd: baseRate,
        billingCycle,
        description: description.trim().slice(0, 1200) || tagline.trim().slice(0, 1200),
        active,
        tagline: tagline.trim().slice(0, 180),
        coverImageUrl: safeCover,
        deliveryDays: Math.max(0, Math.min(365, Number(deliveryDays) || 0)),
        revisions: revisions.trim().slice(0, 40),
        featured,
        deliverables,
        tags,
        ...(packages ? { packages } : {}),
      };

      await onSave(next);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={service.name ? 'Edit Service Listing' : 'Create Marketplace Service'}
      description="Configure deliverables, turnaround time, and optional Basic / Standard / Pro tiers."
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="marketplace-service-form"
            disabled={saving}
            className="px-4 h-9 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Service'}
          </button>
        </>
      }
    >
      <form id="marketplace-service-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium mb-1">Service Title *</label>
            <input
              required
              maxLength={140}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Technical SEO Audit & 90-Day Roadmap"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Category *</label>
            <input
              required
              list="service-cat-options"
              maxLength={80}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
            <datalist id="service-cat-options">
              {DEFAULT_CATEGORIES.map((c) => <option key={c} value={c} />)}
            </datalist>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Billing Type</label>
            <select
              value={billingCycle}
              onChange={(e) => setBillingCycle(e.target.value as BillingCycle)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            >
              {BILLING_CYCLES.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium mb-1">Short Card Tagline</label>
            <input
              maxLength={180}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="One-line outcome shown on the marketplace card..."
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Starting Price (USD)</label>
            <input
              type="number"
              min={0}
              value={defaultRateUsd}
              onChange={(e) => setDefaultRateUsd(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium mb-1">Delivery Days</label>
              <input
                type="number"
                min={0}
                max={365}
                value={deliveryDays}
                onChange={(e) => setDeliveryDays(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Revisions</label>
              <input
                maxLength={40}
                value={revisions}
                onChange={(e) => setRevisions(e.target.value)}
                placeholder="2 revisions"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium mb-1">Full Description</label>
            <textarea
              rows={3}
              maxLength={1200}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain scope, approach, and business outcomes..."
              className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Deliverables (one per line)</label>
            <textarea
              rows={3}
              value={deliverablesText}
              onChange={(e) => setDeliverablesText(e.target.value)}
              placeholder={'Full site crawl report\nCore Web Vitals fixes\n90-day roadmap'}
              className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1">Tags (comma-separated)</label>
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="SEO, Audit, Growth"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Cover Image URL (HTTPS optional)</label>
              <input
                type="url"
                maxLength={500}
                value={coverImageUrl}
                onChange={(e) => setCoverImageUrl(e.target.value)}
                placeholder="https://..."
                className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="rounded border-slate-300 accent-accent"
            />
            Visible in Marketplace
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={featured}
              onChange={(e) => setFeatured(e.target.checked)}
              className="rounded border-slate-300 accent-accent"
            />
            Featured Listing
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={usePackages}
              onChange={(e) => setUsePackages(e.target.checked)}
              className="rounded border-slate-300 accent-accent"
            />
            Enable 3-Tier Packages (Basic / Standard / Pro)
          </label>
        </div>

        {usePackages && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {pkgDrafts.map((pkg, idx) => (
              <div key={pkg.tier} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 bg-slate-50/60 dark:bg-slate-950/40">
                <p className="text-xs font-semibold text-accent">{pkg.tier}</p>
                <input
                  value={pkg.name}
                  onChange={(e) => updatePkg(idx, { name: e.target.value })}
                  placeholder="Tier label"
                  className="w-full h-8 px-2.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min={0}
                    value={pkg.priceUsd}
                    onChange={(e) => updatePkg(idx, { priceUsd: e.target.value })}
                    placeholder="Price"
                    className="h-8 px-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={pkg.deliveryDays}
                    onChange={(e) => updatePkg(idx, { deliveryDays: e.target.value })}
                    placeholder="Days"
                    className="h-8 px-2 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
                <input
                  value={pkg.revisions}
                  onChange={(e) => updatePkg(idx, { revisions: e.target.value })}
                  placeholder="Revisions"
                  className="w-full h-8 px-2.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  value={pkg.summary}
                  onChange={(e) => updatePkg(idx, { summary: e.target.value })}
                  placeholder="Short summary"
                  className="w-full h-8 px-2.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <textarea
                  rows={3}
                  value={pkg.featuresText}
                  onChange={(e) => updatePkg(idx, { featuresText: e.target.value })}
                  placeholder="Features (one per line)"
                  className="w-full p-2 text-[11px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            ))}
          </div>
        )}
      </form>
    </Modal>
  );
};
