import type { BillingCycle, ServicePackageTier, ServiceTemplateTask } from '../types/crm';

export interface MarketplaceInspirationPack {
  key: string;
  name: string;
  category: string;
  tagline: string;
  description: string;
  billingCycle: BillingCycle;
  defaultRateUsd: number;
  deliveryDays: number;
  revisions: string;
  featured: boolean;
  tags: string[];
  deliverables: string[];
  packages: ServicePackageTier[];
  starterTasks: ServiceTemplateTask[];
}

export const SERVICE_CATEGORY_STYLES: Record<
  string,
  { bg: string; accent: string; badge: string }
> = {
  SEO: {
    bg: 'from-emerald-500/15 via-teal-500/10 to-slate-500/5 dark:from-emerald-500/20 dark:via-teal-500/10 dark:to-slate-900',
    accent: 'text-emerald-700 dark:text-emerald-300',
    badge: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  'Paid Ads': {
    bg: 'from-blue-500/15 via-indigo-500/10 to-slate-500/5 dark:from-blue-500/20 dark:via-indigo-500/10 dark:to-slate-900',
    accent: 'text-blue-700 dark:text-blue-300',
    badge: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
  },
  'Web & Dev': {
    bg: 'from-violet-500/15 via-indigo-500/10 to-slate-500/5 dark:from-violet-500/20 dark:via-indigo-500/10 dark:to-slate-900',
    accent: 'text-violet-700 dark:text-violet-300',
    badge: 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
  },
  'Social Media': {
    bg: 'from-rose-500/15 via-orange-500/10 to-slate-500/5 dark:from-rose-500/20 dark:via-orange-500/10 dark:to-slate-900',
    accent: 'text-rose-700 dark:text-rose-300',
    badge: 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  },
  'E-commerce': {
    bg: 'from-amber-500/15 via-yellow-500/10 to-slate-500/5 dark:from-amber-500/20 dark:via-yellow-500/10 dark:to-slate-900',
    accent: 'text-amber-700 dark:text-amber-300',
    badge: 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  Design: {
    bg: 'from-pink-500/15 via-fuchsia-500/10 to-slate-500/5 dark:from-pink-500/20 dark:via-fuchsia-500/10 dark:to-slate-900',
    accent: 'text-pink-700 dark:text-pink-300',
    badge: 'bg-pink-50 dark:bg-pink-950/60 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-800',
  },
  Analytics: {
    bg: 'from-cyan-500/15 via-sky-500/10 to-slate-500/5 dark:from-cyan-500/20 dark:via-sky-500/10 dark:to-slate-900',
    accent: 'text-cyan-700 dark:text-cyan-300',
    badge: 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
  },
  Email: {
    bg: 'from-indigo-500/15 via-sky-500/10 to-slate-500/5 dark:from-indigo-500/20 dark:via-sky-500/10 dark:to-slate-900',
    accent: 'text-indigo-700 dark:text-indigo-300',
    badge: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
  },
  Content: {
    bg: 'from-teal-500/15 via-emerald-500/10 to-slate-500/5 dark:from-teal-500/20 dark:via-emerald-500/10 dark:to-slate-900',
    accent: 'text-teal-700 dark:text-teal-300',
    badge: 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800',
  },
};

export function getCategoryVisual(category: string) {
  const exact = SERVICE_CATEGORY_STYLES[category];
  if (exact) return exact;
  const lower = (category || '').toLowerCase();
  if (lower.includes('seo')) return SERVICE_CATEGORY_STYLES.SEO;
  if (lower.includes('ad') || lower.includes('ppc') || lower.includes('paid')) return SERVICE_CATEGORY_STYLES['Paid Ads'];
  if (lower.includes('web') || lower.includes('dev') || lower.includes('cro')) return SERVICE_CATEGORY_STYLES['Web & Dev'];
  if (lower.includes('social')) return SERVICE_CATEGORY_STYLES['Social Media'];
  if (lower.includes('shop') || lower.includes('ecom')) return SERVICE_CATEGORY_STYLES['E-commerce'];
  if (lower.includes('design') || lower.includes('brand') || lower.includes('creative')) return SERVICE_CATEGORY_STYLES.Design;
  if (lower.includes('data') || lower.includes('analytic') || lower.includes('track')) return SERVICE_CATEGORY_STYLES.Analytics;
  if (lower.includes('email') || lower.includes('crm')) return SERVICE_CATEGORY_STYLES.Email;
  if (lower.includes('content') || lower.includes('copy')) return SERVICE_CATEGORY_STYLES.Content;
  return {
    bg: 'from-slate-500/15 via-blue-500/10 to-slate-500/5 dark:from-slate-700/40 dark:via-slate-800/30 dark:to-slate-900',
    accent: 'text-slate-700 dark:text-slate-300',
    badge: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  };
}

export const SERVICE_INSPIRATION_PACKS: MarketplaceInspirationPack[] = [
  {
    key: 'insp_technical_seo',
    name: 'Technical SEO Audit & Action Plan',
    category: 'SEO',
    tagline: 'Uncover crawl errors, Core Web Vitals bottlenecks, and quick-win ranking fixes.',
    description:
      'A marketplace-style full technical SEO diagnostic covering indexing, site architecture, schema markup, page speed, internal linking, and a prioritized 90-day fix roadmap ready for developers.',
    billingCycle: 'one-time',
    defaultRateUsd: 750,
    deliveryDays: 7,
    revisions: '2 revisions',
    featured: true,
    tags: ['Technical SEO', 'Core Web Vitals', 'Audit'],
    deliverables: [
      'Full Screaming Frog crawl & indexability report',
      'Core Web Vitals speed & mobile usability audit',
      'Schema markup & structured data recommendations',
      'Prioritized 90-day developer action roadmap',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Quick Health Check',
        priceUsd: 750,
        deliveryDays: 5,
        revisions: '1 revision',
        summary: 'Up to 500 URLs crawled with top-priority issues list.',
        features: ['500-URL crawl report', 'GSC error review', 'Top 15 quick-win fixes'],
      },
      {
        tier: 'Standard',
        name: 'Full Technical Audit',
        priceUsd: 1450,
        deliveryDays: 7,
        revisions: '2 revisions',
        summary: 'Deep technical audit plus 90-day roadmap and video walkthrough.',
        features: ['5,000-URL crawl & architecture', 'Core Web Vitals diagnostics', 'Schema plan & Loom walkthrough'],
      },
      {
        tier: 'Pro',
        name: 'Audit + Implementation Sprint',
        priceUsd: 2600,
        deliveryDays: 14,
        revisions: 'Unlimited',
        summary: 'Complete audit with hands-on implementation of priority fixes.',
        features: ['Full site crawl & log review', 'On-site fix implementation', 'QA re-crawl & executive deck'],
      },
    ],
    starterTasks: [
      { title: 'Run full site crawl & collect GSC diagnostics', estimatedHours: 3, priority: 'High', dayOffset: 2 },
      { title: 'Audit Core Web Vitals & mobile rendering', estimatedHours: 2.5, priority: 'Medium', dayOffset: 4 },
      { title: 'Build prioritized 90-day roadmap & walkthrough', estimatedHours: 4, priority: 'High', dayOffset: 7 },
    ],
  },
  {
    key: 'insp_google_ads',
    name: 'Google Ads Search & PMax Engine',
    category: 'Paid Ads',
    tagline: 'High-intent campaign setup, negative keyword shields, and weekly ROAS optimization.',
    description:
      'Built like a top-rated agency PPC gig: complete Google Ads account architecture, conversion tracking check, ad copy testing, bidding guardrails, and transparent performance reporting.',
    billingCycle: 'monthly',
    defaultRateUsd: 1200,
    deliveryDays: 5,
    revisions: 'Ongoing',
    featured: true,
    tags: ['Google Ads', 'PMax', 'PPC'],
    deliverables: [
      'Campaign & ad group architecture built for ROAS',
      'Responsive search ad copy & extensions',
      'Negative keyword & placement exclusions',
      'Bi-weekly optimization & executive report',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Account Setup Only',
        priceUsd: 1200,
        deliveryDays: 5,
        revisions: '2 revisions',
        summary: '1–2 search campaigns launched with tracking verified.',
        features: ['Keyword research & clustering', '3 ad sets + extensions', 'Conversion check'],
      },
      {
        tier: 'Standard',
        name: 'Active Growth Management',
        priceUsd: 2200,
        deliveryDays: 7,
        revisions: 'Ongoing',
        summary: 'Full monthly management for Search + Remarketing.',
        features: ['Up to 5 active campaigns', 'Weekly bid & query tuning', 'Looker Studio dashboard'],
      },
      {
        tier: 'Pro',
        name: 'Omnichannel Scale (Search + PMax)',
        priceUsd: 3800,
        deliveryDays: 7,
        revisions: 'Ongoing',
        summary: 'Full-funnel Search, PMax, YouTube & landing page CRO input.',
        features: ['Unlimited ad groups & testing', 'Feed & PMax optimization', 'Dedicated growth call'],
      },
    ],
    starterTasks: [
      { title: 'Audit ad account & verify conversion tracking', estimatedHours: 2, priority: 'Urgent', dayOffset: 2 },
      { title: 'Build keyword structure & responsive ad copy', estimatedHours: 4, priority: 'High', dayOffset: 4 },
      { title: 'Launch campaigns & negative keyword list', estimatedHours: 2, priority: 'High', dayOffset: 6 },
    ],
  },
  {
    key: 'insp_landing_page',
    name: 'High-Converting Landing Page',
    category: 'Web & Dev',
    tagline: 'Conversion-focused UI, persuasive copy hierarchy, and responsive build ready to launch.',
    description:
      'Designed specifically for paid traffic and product launches. Includes wireframe messaging, modern mobile-first design, speed optimization, and lead capture integration.',
    billingCycle: 'one-time',
    defaultRateUsd: 950,
    deliveryDays: 7,
    revisions: '3 revisions',
    featured: true,
    tags: ['Landing Page', 'CRO', 'Web Design'],
    deliverables: [
      'Conversion wireframe & headline copy structure',
      'Custom responsive desktop & mobile design',
      'Form / CRM integration & thank-you flow',
      'Speed check & QA across modern browsers',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Single Hero Page',
        priceUsd: 950,
        deliveryDays: 5,
        revisions: '2 revisions',
        summary: 'Clean 5-section lead generation landing page.',
        features: ['Hero, proof, features, FAQ, CTA', 'Mobile responsive layout', 'Form hookup'],
      },
      {
        tier: 'Standard',
        name: 'Conversion Funnel Page',
        priceUsd: 1850,
        deliveryDays: 7,
        revisions: '3 revisions',
        summary: 'Full copywriting + custom design + CRM tracking.',
        features: ['Conversion copywriting included', 'Custom illustrations / icons', 'GA4 + Meta Pixel events'],
      },
      {
        tier: 'Pro',
        name: 'Launch Pack + A/B Variants',
        priceUsd: 3200,
        deliveryDays: 12,
        revisions: 'Unlimited',
        summary: 'Main landing page, thank-you page, and 2 A/B test variants.',
        features: ['2 headline/CTA test variants', 'Speed tuning (90+ Lighthouse)', '14-day post-launch tweaks'],
      },
    ],
    starterTasks: [
      { title: 'Collect brand assets & draft conversion wireframe', estimatedHours: 3, priority: 'High', dayOffset: 2 },
      { title: 'Design responsive desktop & mobile layout', estimatedHours: 5, priority: 'High', dayOffset: 5 },
      { title: 'Integrate lead form, analytics & QA', estimatedHours: 2.5, priority: 'Medium', dayOffset: 7 },
    ],
  },
  {
    key: 'insp_social_engine',
    name: 'Social Media Content Engine',
    category: 'Social Media',
    tagline: 'Consistent branded posts, carousels, captions, and monthly scheduling.',
    description:
      'Keep Instagram, LinkedIn, and Facebook active with high-engagement graphics, short-form copy, hashtag sets, and a clean monthly approval calendar.',
    billingCycle: 'monthly',
    defaultRateUsd: 890,
    deliveryDays: 7,
    revisions: '2 revisions',
    featured: false,
    tags: ['Instagram', 'LinkedIn', 'Content'],
    deliverables: [
      'Monthly content calendar for client review',
      'Custom branded post graphics & carousels',
      'Platform-tailored captions & hashtag research',
      'Scheduling & monthly engagement summary',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Starter Presence',
        priceUsd: 890,
        deliveryDays: 7,
        revisions: '2 revisions',
        summary: '12 branded posts/month for 1 platform.',
        features: ['12 designed static/carousel posts', 'Copywriting + hashtags', 'Approval sheet'],
      },
      {
        tier: 'Standard',
        name: 'Multi-Channel Growth',
        priceUsd: 1650,
        deliveryDays: 7,
        revisions: '3 revisions',
        summary: '20 posts + 4 short-form reel briefs across 2 platforms.',
        features: ['20 posts + 4 reel scripts', 'Full scheduling included', 'Monthly KPI recap'],
      },
      {
        tier: 'Pro',
        name: 'Authority Brand Studio',
        priceUsd: 2900,
        deliveryDays: 10,
        revisions: 'Unlimited',
        summary: '30 posts + 8 edited short videos across 3 platforms.',
        features: ['Daily posting cadence', 'Community reply playbook', 'Executive strategy call'],
      },
    ],
    starterTasks: [
      { title: 'Plan monthly content pillars & calendar', estimatedHours: 2.5, priority: 'High', dayOffset: 2 },
      { title: 'Design batch of branded posts & captions', estimatedHours: 6, priority: 'Medium', dayOffset: 5 },
      { title: 'Client approval & schedule posts', estimatedHours: 1.5, priority: 'Medium', dayOffset: 7 },
    ],
  },
  {
    key: 'insp_shopify_cro',
    name: 'Shopify CRO & Speed Optimization',
    category: 'E-commerce',
    tagline: 'Lift add-to-cart rates, cut load times, and remove checkout friction.',
    description:
      'Focused e-commerce sprint identifying drop-offs across product pages, cart drawers, and mobile checkout—paired with concrete UX and speed upgrades.',
    billingCycle: 'one-time',
    defaultRateUsd: 1100,
    deliveryDays: 8,
    revisions: '2 revisions',
    featured: false,
    tags: ['Shopify', 'CRO', 'Speed'],
    deliverables: [
      'Product page, cart & checkout friction audit',
      'Mobile speed & app bloat cleanup report',
      'High-impact wireframe mockups for PDPs',
      'Prioritized A/B testing backlog',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Store Speed Tune-Up',
        priceUsd: 1100,
        deliveryDays: 5,
        revisions: '1 revision',
        summary: 'Image compression, script audit & theme speed wins.',
        features: ['Before/after speed report', 'Unused app cleanup list', 'Theme asset fixes'],
      },
      {
        tier: 'Standard',
        name: 'CRO Audit + PDP Redesign',
        priceUsd: 2100,
        deliveryDays: 8,
        revisions: '2 revisions',
        summary: 'Full funnel audit plus redesigned product page layout.',
        features: ['Heatmap & GA4 drop-off check', 'Mobile-first PDP mockup', '30-day test plan'],
      },
      {
        tier: 'Pro',
        name: 'Full Implementation Sprint',
        priceUsd: 3500,
        deliveryDays: 14,
        revisions: '3 revisions',
        summary: 'Audit, design, and live Shopify theme improvements.',
        features: ['Slide cart & upsell setup', 'Speed + UX implementation', 'Post-launch QA'],
      },
    ],
    starterTasks: [
      { title: 'Review GA4 funnel & mobile checkout flow', estimatedHours: 2.5, priority: 'High', dayOffset: 2 },
      { title: 'Audit theme scripts, images & installed apps', estimatedHours: 3, priority: 'Medium', dayOffset: 4 },
      { title: 'Deliver CRO recommendations & PDP fixes', estimatedHours: 4, priority: 'High', dayOffset: 8 },
    ],
  },
  {
    key: 'insp_brand_identity',
    name: 'Brand Identity & Visual Kit',
    category: 'Design',
    tagline: 'Cohesive logo suite, color palette, typography, and ready-to-use brand guide.',
    description:
      'Give your business a sharp, trustworthy look across web, pitch decks, and social channels with a complete, scalable identity system.',
    billingCycle: 'one-time',
    defaultRateUsd: 1250,
    deliveryDays: 10,
    revisions: '3 revisions',
    featured: false,
    tags: ['Branding', 'Logo', 'Guidelines'],
    deliverables: [
      'Primary logo, submark & favicon files (SVG/PNG)',
      'Typography hierarchy & color token palette',
      'Mini brand guidelines PDF deck',
      'Social media profile & banner templates',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Essential Logo Pack',
        priceUsd: 1250,
        deliveryDays: 7,
        revisions: '2 revisions',
        summary: '2 concepts, primary logo + icon variations.',
        features: ['SVG, PNG, PDF exports', 'Color palette card', 'Commercial rights'],
      },
      {
        tier: 'Standard',
        name: 'Complete Brand System',
        priceUsd: 2400,
        deliveryDays: 10,
        revisions: '3 revisions',
        summary: 'Full identity kit, guidelines & social assets.',
        features: ['3 logo concepts', 'Brand guidelines PDF', 'Social avatar & banner pack'],
      },
      {
        tier: 'Pro',
        name: 'Brand + Launch Collateral',
        priceUsd: 4200,
        deliveryDays: 16,
        revisions: 'Unlimited',
        summary: 'Identity, pitch deck template & ad design starter kit.',
        features: ['10-slide pitch deck template', 'Ad creative templates', 'Figma design library'],
      },
    ],
    starterTasks: [
      { title: 'Brand discovery brief & moodboard directions', estimatedHours: 3, priority: 'High', dayOffset: 2 },
      { title: 'Present logo concepts & color directions', estimatedHours: 6, priority: 'High', dayOffset: 6 },
      { title: 'Finalize brand kit & export source files', estimatedHours: 4, priority: 'Medium', dayOffset: 10 },
    ],
  },
  {
    key: 'insp_ga4_tracking',
    name: 'GA4 & Conversion Tracking Setup',
    category: 'Analytics',
    tagline: 'Accurate event tracking, GTM containers, and executive KPI reporting.',
    description:
      'Stop guessing which channels drive revenue. We wire clean GA4, Google Tag Manager, Meta CAPI/Pixel, and Google Ads conversions with full QA testing.',
    billingCycle: 'one-time',
    defaultRateUsd: 650,
    deliveryDays: 4,
    revisions: '2 revisions',
    featured: false,
    tags: ['GA4', 'GTM', 'Tracking'],
    deliverables: [
      'Clean Google Tag Manager container & naming spec',
      'GA4 lead/purchase event & funnel tracking',
      'Google Ads & Meta Pixel conversion sync',
      'QA recording proving accurate firing',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'GA4 + Lead Events',
        priceUsd: 650,
        deliveryDays: 3,
        revisions: '1 revision',
        summary: 'Core GA4 & up to 5 conversion events via GTM.',
        features: ['GTM + GA4 setup', 'Form/button click tracking', 'DebugView verification'],
      },
      {
        tier: 'Standard',
        name: 'Multi-Channel Ads Tracking',
        priceUsd: 1150,
        deliveryDays: 5,
        revisions: '2 revisions',
        summary: 'GA4 + Google Ads + Meta Pixel + Looker overview.',
        features: ['Enhanced conversions', 'E-commerce / lead events', '1-page KPI dashboard'],
      },
      {
        tier: 'Pro',
        name: 'Server-Side + Attribution Suite',
        priceUsd: 2100,
        deliveryDays: 10,
        revisions: '3 revisions',
        summary: 'Server-side GTM, Meta CAPI & custom revenue reporting.',
        features: ['Server-side container', 'Consent mode v2', 'Executive attribution report'],
      },
    ],
    starterTasks: [
      { title: 'Audit existing tags, pixels & conversion goals', estimatedHours: 1.5, priority: 'High', dayOffset: 1 },
      { title: 'Configure GTM events & ad platform links', estimatedHours: 3, priority: 'High', dayOffset: 3 },
      { title: 'Run QA tests & deliver tracking doc', estimatedHours: 1.5, priority: 'Medium', dayOffset: 4 },
    ],
  },
  {
    key: 'insp_email_flows',
    name: 'Email Lifecycle Automation Flows',
    category: 'Email',
    tagline: 'Automated welcome, cart recovery, and win-back flows that convert 24/7.',
    description:
      'Turn subscribers and leads into repeat buyers with designed, copywritten email sequences inside Klaviyo, HubSpot, or Mailchimp.',
    billingCycle: 'one-time',
    defaultRateUsd: 900,
    deliveryDays: 7,
    revisions: '2 revisions',
    featured: false,
    tags: ['Klaviyo', 'Email Marketing', 'Automation'],
    deliverables: [
      'Strategy map for automated triggers & timing',
      'Responsive branded email templates',
      'Persuasive subject lines & body copy',
      'Deliverability check (SPF/DKIM/DMARC review)',
    ],
    packages: [
      {
        tier: 'Basic',
        name: 'Welcome Sequence (3 Emails)',
        priceUsd: 900,
        deliveryDays: 5,
        revisions: '2 revisions',
        summary: 'Lead nurture welcome flow designed & live.',
        features: ['3 custom emails', 'Copywriting included', 'Trigger QA test'],
      },
      {
        tier: 'Standard',
        name: 'Core Revenue Flows (3 Flows)',
        priceUsd: 1950,
        deliveryDays: 7,
        revisions: '2 revisions',
        summary: 'Welcome, Abandoned Cart & Post-Purchase sequences.',
        features: ['9 designed emails', 'Segmentation rules', 'Deliverability check'],
      },
      {
        tier: 'Pro',
        name: 'Full Lifecycle Engine (6 Flows)',
        priceUsd: 3400,
        deliveryDays: 14,
        revisions: '3 revisions',
        summary: 'Complete retention engine + A/B subject testing.',
        features: ['18 custom emails', 'Win-back & VIP flows', '30-day KPI optimization'],
      },
    ],
    starterTasks: [
      { title: 'Map automation triggers & email copy outline', estimatedHours: 2.5, priority: 'High', dayOffset: 2 },
      { title: 'Design templates & build live flows', estimatedHours: 5, priority: 'High', dayOffset: 5 },
      { title: 'Test deliverability & launch sequences', estimatedHours: 1.5, priority: 'Medium', dayOffset: 7 },
    ],
  },
];
