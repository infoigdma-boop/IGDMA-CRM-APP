import {
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { CrmService, CrmServiceTemplate, CrmSettings } from '../types/crm';

export const STARTER_SERVICES: CrmService[] = [
  {
    id: 'svc_tech_seo',
    name: 'Technical SEO Audit & Fixes',
    category: 'SEO',
    defaultRateUsd: 1800,
    billingCycle: 'one-time',
    description: 'Crawlability, Core Web Vitals, schema markup, indexation cleanup, and technical remediation.',
    active: true,
  },
  {
    id: 'svc_onpage_seo',
    name: 'On-Page & Content SEO Retainer',
    category: 'SEO',
    defaultRateUsd: 2200,
    billingCycle: 'monthly',
    description: 'Keyword clustering, metadata optimization, internal linking, and monthly content refreshes.',
    active: true,
  },
  {
    id: 'svc_link_building',
    name: 'Link Building & Digital PR',
    category: 'SEO',
    defaultRateUsd: 1500,
    billingCycle: 'monthly',
    description: 'Authority backlink outreach, digital PR campaigns, and editorial placements.',
    active: true,
  },
  {
    id: 'svc_local_seo',
    name: 'Local SEO & Google Business Profile',
    category: 'SEO',
    defaultRateUsd: 850,
    billingCycle: 'monthly',
    description: 'GBP optimization, local citation building, review velocity workflows, and map pack rankings.',
    active: true,
  },
  {
    id: 'svc_google_ads',
    name: 'Google Ads (Search / Shopping / PMax)',
    category: 'Paid Media',
    defaultRateUsd: 2000,
    billingCycle: 'monthly',
    description: 'Full-funnel Search, Shopping feed tuning, and Performance Max optimization with weekly bid QA.',
    active: true,
  },
  {
    id: 'svc_meta_ads',
    name: 'Meta Ads (Facebook & Instagram)',
    category: 'Paid Media',
    defaultRateUsd: 1800,
    billingCycle: 'monthly',
    description: 'Creative testing matrices, Advantage+ scaling, CAPI tracking, and ROAS management.',
    active: true,
  },
  {
    id: 'svc_linkedin_b2b',
    name: 'LinkedIn B2B Lead Generation',
    category: 'Paid Media',
    defaultRateUsd: 1900,
    billingCycle: 'monthly',
    description: 'ABM audience targeting, Sponsored Content, Lead Gen Forms, and pipeline attribution.',
    active: true,
  },
  {
    id: 'svc_tiktok_ads',
    name: 'TikTok & Short-Form Paid Social',
    category: 'Paid Media',
    defaultRateUsd: 1600,
    billingCycle: 'monthly',
    description: 'UGC-led ad creative sprints, Spark Ads amplification, and hook-rate iteration.',
    active: true,
  },
  {
    id: 'svc_cro',
    name: 'Conversion Rate Optimization (CRO)',
    category: 'Conversion',
    defaultRateUsd: 2400,
    billingCycle: 'monthly',
    description: 'Heatmaps, funnel drop-off diagnostics, A/B testing hypotheses, and checkout UX fixes.',
    active: true,
  },
  {
    id: 'svc_web_dev',
    name: 'Custom Website Design & Development',
    category: 'Web & Dev',
    defaultRateUsd: 6500,
    billingCycle: 'one-time',
    description: 'Responsive, high-converting web architecture tailored for SEO speed and brand authority.',
    active: true,
  },
  {
    id: 'svc_shopify_opt',
    name: 'Shopify & E-Commerce Optimization',
    category: 'Web & Dev',
    defaultRateUsd: 3200,
    billingCycle: 'one-time',
    description: 'Theme performance tuning, PDP conversion architecture, upsell flows, and speed audits.',
    active: true,
  },
  {
    id: 'svc_landing_page',
    name: 'Landing Page Design & Copywriting',
    category: 'Conversion',
    defaultRateUsd: 1400,
    billingCycle: 'one-time',
    description: 'Direct-response messaging, wireframe, responsive build, and event tracking setup.',
    active: true,
  },
  {
    id: 'svc_content_marketing',
    name: 'Content Marketing & Blog Writing',
    category: 'Content',
    defaultRateUsd: 1700,
    billingCycle: 'monthly',
    description: 'SME-informed editorial calendars, long-form SEO guides, and distribution briefs.',
    active: true,
  },
  {
    id: 'svc_smm_organic',
    name: 'Social Media Management (Organic)',
    category: 'Content',
    defaultRateUsd: 1300,
    billingCycle: 'monthly',
    description: 'Platform-native content calendars, scheduling, community responses, and monthly growth reports.',
    active: true,
  },
  {
    id: 'svc_klaviyo',
    name: 'Email & SMS Automation (Klaviyo)',
    category: 'Retention',
    defaultRateUsd: 1650,
    billingCycle: 'monthly',
    description: 'Welcome, abandoned cart, post-purchase flows, list hygiene, and campaign calendars.',
    active: true,
  },
  {
    id: 'svc_brand_design',
    name: 'Graphic Design & Brand Identity',
    category: 'Creative',
    defaultRateUsd: 2800,
    billingCycle: 'one-time',
    description: 'Visual identity systems, typography, ad templates, pitch decks, and brand guidelines.',
    active: true,
  },
  {
    id: 'svc_video_reels',
    name: 'Short-Form Video Editing & Reels',
    category: 'Creative',
    defaultRateUsd: 1450,
    billingCycle: 'monthly',
    description: 'High-retention Reels, Shorts, and TikTok edits with dynamic captions and hook pacing.',
    active: true,
  },
  {
    id: 'svc_ga4_gtm',
    name: 'GA4, GTM & Analytics Implementation',
    category: 'Analytics',
    defaultRateUsd: 1200,
    billingCycle: 'one-time',
    description: 'Server-side tracking, GA4 event taxonomy, conversion API setup, and Looker Studio dashboards.',
    active: true,
  },
  {
    id: 'svc_growth_strategy',
    name: 'Full-Funnel Growth Strategy Consulting',
    category: 'Strategy',
    defaultRateUsd: 3500,
    billingCycle: 'quarterly',
    description: 'Channel mix modeling, CAC/LTV forecasting, quarterly OKRs, and executive advisory.',
    active: true,
  },
];

export const STARTER_TEMPLATES: CrmServiceTemplate[] = [
  {
    id: 'tpl_tech_seo',
    serviceId: 'svc_tech_seo',
    tasks: [
      { title: 'Run full Screaming Frog crawl & export issues', estimatedHours: 3, priority: 'High', dayOffset: 2 },
      { title: 'Audit Core Web Vitals & mobile usability', estimatedHours: 2.5, priority: 'High', dayOffset: 4 },
      { title: 'Implement schema markup & XML sitemap fixes', estimatedHours: 4, priority: 'Medium', dayOffset: 8 },
      { title: 'Deliver QA walkthrough & executive Loom', estimatedHours: 1.5, priority: 'Medium', dayOffset: 12 },
    ],
  },
  {
    id: 'tpl_google_ads',
    serviceId: 'svc_google_ads',
    tasks: [
      { title: 'Verify GA4/GTM conversion actions & enhanced conversions', estimatedHours: 2, priority: 'Urgent', dayOffset: 2 },
      { title: 'Build Search & PMax campaign structure + negative list', estimatedHours: 5, priority: 'High', dayOffset: 5 },
      { title: 'Write responsive search ad copy variants', estimatedHours: 2.5, priority: 'Medium', dayOffset: 7 },
      { title: 'First 7-day search term pruning & bid review', estimatedHours: 1.5, priority: 'High', dayOffset: 14 },
    ],
  },
  {
    id: 'tpl_meta_ads',
    serviceId: 'svc_meta_ads',
    tasks: [
      { title: 'Audit Meta Pixel & Conversions API event match quality', estimatedHours: 2, priority: 'Urgent', dayOffset: 2 },
      { title: 'Create creative testing brief (hooks, formats, angles)', estimatedHours: 3, priority: 'High', dayOffset: 4 },
      { title: 'Launch prospecting + retargeting ad sets', estimatedHours: 3, priority: 'High', dayOffset: 6 },
    ],
  },
];

export const DEFAULT_ICHAT_CHANNELS = [
  { id: 'channel_general', name: '#general', type: 'channel' as const },
  { id: 'channel_sales', name: '#sales', type: 'channel' as const },
  { id: 'channel_finance', name: '#finance', type: 'channel' as const },
  { id: 'channel_management', name: '#management', type: 'channel' as const },
];

export async function isStarterDataInitialized(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'crm_meta', 'bootstrap'));
    return snap.exists() && snap.data()?.initialized === true;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'crm_meta/bootstrap');
  }
}

export async function seedStarterData(ownerUid: string): Promise<{ created: number; alreadyInitialized: boolean }> {
  try {
    const metaRef = doc(db, 'crm_meta', 'bootstrap');
    const existingMeta = await getDoc(metaRef);
    if (existingMeta.exists() && existingMeta.data()?.initialized === true) {
      return { created: 0, alreadyInitialized: true };
    }

    const batch = writeBatch(db);
    let count = 0;

    for (const svc of STARTER_SERVICES) {
      batch.set(doc(db, 'crm_services', svc.id), svc);
      count++;
    }

    for (const tpl of STARTER_TEMPLATES) {
      batch.set(doc(db, 'crm_service_templates', tpl.id), tpl);
      count++;
    }

    for (const ch of DEFAULT_ICHAT_CHANNELS) {
      batch.set(doc(db, 'ichat_rooms', ch.id), {
        id: ch.id,
        name: ch.name,
        type: ch.type,
        memberUids: [ownerUid],
        lastMessageText: `Welcome to ${ch.name}`,
        lastMessageAt: serverTimestamp(),
        createdBy: ownerUid,
      });
      count++;
    }

    const defaultSettings: CrmSettings = {
      agencyName: 'IGDMA — International Growth & Digital Marketing Agency',
      defaultCurrency: 'USD',
      defaultTaxRate: 0,
      invoicePrefix: 'IGD',
      sheetsWebhookUrl: '',
      sheetsSecretToken: '',
    };
    batch.set(doc(db, 'crm_settings', 'workspace'), {
      ...defaultSettings,
      updatedAt: serverTimestamp(),
    });
    count++;

    batch.set(metaRef, {
      initialized: true,
      ownerUid,
      seededAt: serverTimestamp(),
      version: '2.0',
    });

    await batch.commit();
    return { created: count, alreadyInitialized: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'crm_meta/bootstrap');
  }
}

export async function seedMissingStarterData(ownerUid: string): Promise<{ added: number }> {
  try {
    const batch = writeBatch(db);
    let added = 0;

    for (const svc of STARTER_SERVICES) {
      const ref = doc(db, 'crm_services', svc.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(ref, svc);
        added++;
      }
    }

    for (const tpl of STARTER_TEMPLATES) {
      const ref = doc(db, 'crm_service_templates', tpl.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(ref, tpl);
        added++;
      }
    }

    for (const ch of DEFAULT_ICHAT_CHANNELS) {
      const ref = doc(db, 'ichat_rooms', ch.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(ref, {
          id: ch.id,
          name: ch.name,
          type: ch.type,
          memberUids: [ownerUid],
          lastMessageText: `Welcome to ${ch.name}`,
          lastMessageAt: serverTimestamp(),
          createdBy: ownerUid,
        });
        added++;
      }
    }

    if (added > 0) {
      await batch.commit();
    }
    return { added };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'crm_services');
  }
}
