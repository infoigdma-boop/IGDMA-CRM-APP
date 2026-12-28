import type { Timestamp } from 'firebase/firestore';

export type UserRole =
  | 'Owner'
  | 'Admin'
  | 'Manager'
  | 'Sales'
  | 'Team Member'
  | 'Finance'
  | 'Client';

export type Currency = 'USD' | 'EUR' | 'GBP' | 'BDT' | 'AUD' | 'CAD';
export type Priority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type BillingCycle = 'one-time' | 'monthly' | 'quarterly';
export type LeadStatus = 'New' | 'Qualified' | 'Contacted' | 'Converted' | 'Disqualified';
export type DealStage = 'New' | 'Contacted' | 'Meeting' | 'Proposal' | 'Negotiation' | 'Won' | 'Lost';
export type ProposalStatus = 'Draft' | 'Sent' | 'Accepted' | 'Revision Requested' | 'Declined';
export type ClientStatus = 'Onboarding' | 'Active' | 'Paused' | 'Churned';
export type ProjectStatus = 'Planning' | 'In Progress' | 'Review' | 'Completed' | 'On Hold';
export type TaskStatus = 'To Do' | 'In Progress' | 'Client Review' | 'Done';
export type ApprovalStatus = 'Pending' | 'Approved' | 'Changes Requested';
export type InvoiceStatus = 'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Cancelled';
export type PaymentMethod = 'Bank Transfer' | 'PayPal' | 'Stripe' | 'Payoneer' | 'bKash' | 'Cash';
export type ChatRoomType = 'channel' | 'dm' | 'client';

export type AppTab =
  | 'dashboard'
  | 'leads'
  | 'deals'
  | 'clients'
  | 'projects'
  | 'tasks'
  | 'finance'
  | 'timelogs'
  | 'files'
  | 'team'
  | 'ichat'
  | 'sheets'
  | 'admin'
  | 'settings';

export interface LineItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface CrmMeta {
  initialized: boolean;
  ownerUid: string;
  seededAt: Timestamp | null;
  version: string;
}

export interface AuthLink {
  email: string;
  lastLoginAt: Timestamp | null;
  role: UserRole;
}

export interface EmailRole {
  email: string;
  role: UserRole;
  clientIds: string[];
  assignedBy: string;
  updatedAt: Timestamp | null;
}

export interface CrmUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  clientIds: string[];
  department?: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CrmStaffPublic {
  uid: string;
  displayName: string;
  role: UserRole;
  department?: string;
  avatarUrl?: string;
}

export interface CrmService {
  id: string;
  name: string;
  category: string;
  defaultRateUsd: number;
  billingCycle: BillingCycle;
  description: string;
  active: boolean;
}

export interface ServiceTemplateTask {
  title: string;
  estimatedHours: number;
  priority: Priority;
  dayOffset: number;
}

export interface CrmServiceTemplate {
  id: string;
  serviceId: string;
  tasks: ServiceTemplateTask[];
}

export interface CrmSettings {
  agencyName: string;
  defaultCurrency: Currency;
  defaultTaxRate: number;
  invoicePrefix: string;
  sheetsWebhookUrl?: string;
  sheetsSecretToken?: string;
  updatedAt?: Timestamp | null;
}

export interface CrmCompany {
  id: string;
  name: string;
  website?: string;
  industry?: string;
  country?: string;
  ownerUid: string;
  createdAt: Timestamp | null;
}

export interface CrmContact {
  id: string;
  companyId: string;
  name: string;
  email: string;
  phone?: string;
  role?: string;
  ownerUid: string;
  createdAt: Timestamp | null;
}

export interface CrmLead {
  id: string;
  name: string;
  companyName: string;
  email: string;
  phone?: string;
  source: string;
  estMonthlyBudgetUsd: number;
  estTraffic?: number;
  status: LeadStatus;
  ownerUid: string;
  notes?: string;
  createdAt: Timestamp | null;
}

export interface CrmDeal {
  id: string;
  title: string;
  companyId?: string;
  contactId?: string;
  leadId?: string;
  valueUsd: number;
  currency: Currency;
  stage: DealStage;
  probability: number;
  expectedCloseDate: string;
  ownerUid: string;
  createdAt: Timestamp | null;
}

export interface CrmProposal {
  id: string;
  dealId: string;
  clientId?: string;
  version: number;
  title: string;
  lineItems: LineItem[];
  totalUsd: number;
  status: ProposalStatus;
  clientFeedback?: string;
  updatedAt: Timestamp | null;
}

export interface CrmClient {
  id: string;
  name: string;
  companyId?: string;
  primaryEmail: string;
  country: string;
  currency: Currency;
  status: ClientStatus;
  totalRetainerUsd: number;
  createdAt: Timestamp | null;
}

export interface CrmOnboarding {
  id: string;
  clientId: string;
  title: string;
  completed: boolean;
  dueDate?: string;
  ownerUid?: string;
  updatedAt: Timestamp | null;
}

export interface CrmProject {
  id: string;
  clientId: string;
  name: string;
  serviceId?: string;
  status: ProjectStatus;
  startDate: string;
  dueDate: string;
  budgetUsd: number;
  managerUid: string;
  createdAt: Timestamp | null;
}

export interface CrmTask {
  id: string;
  projectId: string;
  clientId: string;
  title: string;
  description?: string;
  assigneeUid?: string;
  priority: Priority;
  status: TaskStatus;
  estimatedHours: number;
  actualHours: number;
  dueDate: string;
  clientApprovalStatus: ApprovalStatus;
  clientFeedback?: string;
  updatedAt: Timestamp | null;
}

export interface CrmTimeLog {
  id: string;
  taskId: string;
  projectId: string;
  clientId: string;
  userUid: string;
  hours: number;
  date: string;
  billable: boolean;
  note: string;
  createdAt: Timestamp | null;
}

export interface CrmInvoice {
  id: string;
  invoiceNumber: string;
  clientId: string;
  projectId?: string;
  currency: Currency;
  lineItems: LineItem[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  createdAt: Timestamp | null;
}

export interface CrmPayment {
  id: string;
  invoiceId: string;
  clientId: string;
  amount: number;
  currency: Currency;
  method: PaymentMethod;
  reference?: string;
  paidAt: string;
  createdAt: Timestamp | null;
}

export interface CrmExpense {
  id: string;
  category: string;
  vendor: string;
  amount: number;
  currency: Currency;
  date: string;
  description: string;
  recordedBy: string;
  createdAt: Timestamp | null;
}

export interface CrmFile {
  id: string;
  clientId: string;
  projectId?: string;
  name: string;
  fileUrl: string;
  mimeType?: string;
  uploadedBy: string;
  createdAt: Timestamp | null;
}

export interface CrmNotification {
  id: string;
  recipientUid: string;
  title: string;
  body: string;
  read: boolean;
  linkTab?: AppTab;
  createdAt: Timestamp | null;
}

export interface CrmAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: Timestamp | null;
}

export interface IChatRoom {
  id: string;
  name: string;
  type: ChatRoomType;
  clientId?: string;
  memberUids: string[];
  lastMessageText?: string;
  lastMessageAt?: Timestamp | null;
  createdBy: string;
}

export interface IChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  text: string;
  replyToId?: string;
  attachmentLabel?: string;
  attachmentUrl?: string;
  reactions: Record<string, string[]>;
  readBy: string[];
  edited: boolean;
  createdAt: Timestamp | null;
}

export const ALL_ROLES: UserRole[] = [
  'Owner',
  'Admin',
  'Manager',
  'Sales',
  'Team Member',
  'Finance',
  'Client',
];

export const ALL_CURRENCIES: Currency[] = ['USD', 'EUR', 'GBP', 'BDT', 'AUD', 'CAD'];

export const CURRENCY_SYMBOLS: Record<Currency, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  BDT: '৳',
  AUD: 'A$',
  CAD: 'C$',
};

export const DEAL_STAGES: DealStage[] = [
  'New',
  'Contacted',
  'Meeting',
  'Proposal',
  'Negotiation',
  'Won',
  'Lost',
];

export const LEAD_STATUSES: LeadStatus[] = [
  'New',
  'Qualified',
  'Contacted',
  'Converted',
  'Disqualified',
];

export const TASK_STATUSES: TaskStatus[] = ['To Do', 'In Progress', 'Client Review', 'Done'];
export const PRIORITIES: Priority[] = ['Low', 'Medium', 'High', 'Urgent'];
export const PROJECT_STATUSES: ProjectStatus[] = [
  'Planning',
  'In Progress',
  'Review',
  'Completed',
  'On Hold',
];
export const INVOICE_STATUSES: InvoiceStatus[] = ['Draft', 'Sent', 'Paid', 'Overdue', 'Cancelled'];
export const PAYMENT_METHODS: PaymentMethod[] = [
  'Bank Transfer',
  'PayPal',
  'Stripe',
  'Payoneer',
  'bKash',
  'Cash',
];

export const isStaffRole = (role: UserRole): boolean => role !== 'Client';
export const isOwnerOrAdminRole = (role: UserRole): boolean => role === 'Owner' || role === 'Admin';
export const isSalesOrManagerRole = (role: UserRole): boolean =>
  role === 'Owner' || role === 'Admin' || role === 'Manager' || role === 'Sales';
export const isFinanceOrAdminRole = (role: UserRole): boolean =>
  role === 'Owner' || role === 'Admin' || role === 'Finance';
export const canViewFinanceRole = (role: UserRole): boolean =>
  role === 'Owner' || role === 'Admin' || role === 'Finance' || role === 'Manager' || role === 'Client';

export type AccentPreset = 'cobalt' | 'emerald' | 'indigo' | 'teal' | 'amber' | 'slate';
export type AnnouncementTone = 'info' | 'success' | 'warning';
export type AdminCmsTab =
  | 'branding'
  | 'announcement'
  | 'menus'
  | 'dashboard'
  | 'services'
  | 'channels'
  | 'permissions'
  | 'smtp'
  | 'backup';

export type DashboardWidgetId =
  | 'admin_control'
  | 'quick_actions'
  | 'kpis'
  | 'pipeline_chart'
  | 'task_chart'
  | 'recent_deliverables';

export interface BrandingConfig {
  wordmark: string;
  agencyName: string;
  tagline: string;
  logoUrl: string;
  footerNote: string;
  accentPreset: AccentPreset;
}

export interface AnnouncementConfig {
  enabled: boolean;
  tone: AnnouncementTone;
  message: string;
  ctaLabel: string;
  ctaTarget: string;
}

export interface HeroConfig {
  welcomeHeadline: string;
  welcomeSubtitle: string;
  clientNotice: string;
}

export interface MenuItemConfig {
  id: AppTab;
  label: string;
  section: string;
  order: number;
  visible: boolean;
  mobilePinned: boolean;
}

export interface DashboardWidgetConfig {
  id: DashboardWidgetId;
  label: string;
  visible: boolean;
  order: number;
}

export interface KpiLabelsConfig {
  activeClients: string;
  weightedPipeline: string;
  revenuePaid: string;
  overdueInvoices: string;
  openTasks: string;
  pendingApprovals: string;
}

export interface QuickLinkConfig {
  id: string;
  label: string;
  description: string;
  target: string;
}

export interface DashboardConfig {
  widgets: DashboardWidgetConfig[];
  kpiLabels: KpiLabelsConfig;
  quickLinks: QuickLinkConfig[];
}

export type NonAdminRole = Exclude<UserRole, 'Owner' | 'Admin'>;

export interface AdminCmsConfig {
  branding: BrandingConfig;
  announcement: AnnouncementConfig;
  hero: HeroConfig;
  menuItems: MenuItemConfig[];
  dashboard: DashboardConfig;
  permissions: Partial<Record<AppTab, UserRole[]>>;
  updatedAt?: Timestamp | null;
  updatedBy?: string;
}

export const NON_ADMIN_ROLES: NonAdminRole[] = [
  'Manager',
  'Sales',
  'Team Member',
  'Finance',
  'Client',
];

export const ACCENT_PRESETS: Record<
  AccentPreset,
  { name: string; swatch: string; hover: string; soft: string; description: string }
> = {
  cobalt: {
    name: 'Cobalt',
    swatch: '#2563eb',
    hover: '#1d4ed8',
    soft: '#eff6ff',
    description: 'Clean executive blue',
  },
  emerald: {
    name: 'Emerald',
    swatch: '#059669',
    hover: '#047857',
    soft: '#ecfdf5',
    description: 'Growth & revenue green',
  },
  indigo: {
    name: 'Indigo',
    swatch: '#4f46e5',
    hover: '#4338ca',
    soft: '#eef2ff',
    description: 'Modern product violet-blue',
  },
  teal: {
    name: 'Teal',
    swatch: '#0d9488',
    hover: '#0f766e',
    soft: '#f0fdfa',
    description: 'Calm studio cyan-green',
  },
  amber: {
    name: 'Amber',
    swatch: '#d97706',
    hover: '#b45309',
    soft: '#fffbeb',
    description: 'Warm editorial gold',
  },
  slate: {
    name: 'Slate',
    swatch: '#334155',
    hover: '#1e293b',
    soft: '#f1f5f9',
    description: 'Minimal monochrome ink',
  },
};

export const DEFAULT_MENU_ITEMS: MenuItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', section: 'Core', order: 0, visible: true, mobilePinned: true },
  { id: 'ichat', label: 'iChat', section: 'Core', order: 1, visible: true, mobilePinned: true },
  { id: 'leads', label: 'Leads', section: 'Sales', order: 2, visible: true, mobilePinned: false },
  { id: 'deals', label: 'Deals & Proposals', section: 'Sales', order: 3, visible: true, mobilePinned: false },
  { id: 'clients', label: 'Clients', section: 'Delivery', order: 4, visible: true, mobilePinned: false },
  { id: 'projects', label: 'Projects', section: 'Delivery', order: 5, visible: true, mobilePinned: true },
  { id: 'tasks', label: 'Tasks', section: 'Delivery', order: 6, visible: true, mobilePinned: true },
  { id: 'timelogs', label: 'Time Logs', section: 'Delivery', order: 7, visible: true, mobilePinned: false },
  { id: 'files', label: 'Files', section: 'Delivery', order: 8, visible: true, mobilePinned: false },
  { id: 'finance', label: 'Finance', section: 'Operations', order: 9, visible: true, mobilePinned: false },
  { id: 'team', label: 'Team & Audit', section: 'Operations', order: 10, visible: true, mobilePinned: false },
  { id: 'sheets', label: 'Sheets Studio', section: 'Operations', order: 11, visible: true, mobilePinned: false },
  { id: 'admin', label: 'Admin Control', section: 'Administration', order: 12, visible: true, mobilePinned: false },
  { id: 'settings', label: 'Settings', section: 'Administration', order: 13, visible: true, mobilePinned: false },
];

export const DEFAULT_DASHBOARD_WIDGETS: DashboardWidgetConfig[] = [
  { id: 'admin_control', label: 'Admin Control Panel', visible: true, order: 0 },
  { id: 'quick_actions', label: 'Quick Links & Actions', visible: true, order: 1 },
  { id: 'kpis', label: 'KPI Metrics Strip', visible: true, order: 2 },
  { id: 'pipeline_chart', label: 'Pipeline by Stage Chart', visible: true, order: 3 },
  { id: 'task_chart', label: 'Task Delivery Chart', visible: true, order: 4 },
  { id: 'recent_deliverables', label: 'Upcoming Deliverables Queue', visible: true, order: 5 },
];

export const DEFAULT_PERMISSIONS: Partial<Record<AppTab, UserRole[]>> = {
  dashboard: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  ichat: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  leads: ['Owner', 'Admin', 'Manager', 'Sales'],
  deals: ['Owner', 'Admin', 'Manager', 'Sales'],
  clients: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  projects: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  tasks: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  timelogs: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance'],
  files: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  finance: ['Owner', 'Admin', 'Finance', 'Manager', 'Client'],
  team: ['Owner', 'Admin'],
  sheets: ['Owner', 'Admin'],
  admin: ['Owner', 'Admin'],
  settings: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
};

export const DEFAULT_ADMIN_CMS: AdminCmsConfig = {
  branding: {
    wordmark: 'IGDMA',
    agencyName: 'IGDMA — International Growth & Digital Marketing Agency',
    tagline: 'Agency CRM & Client Workspace',
    logoUrl: '',
    footerNote: '© IGDMA Workspace',
    accentPreset: 'cobalt',
  },
  announcement: {
    enabled: false,
    tone: 'info',
    message: '',
    ctaLabel: '',
    ctaTarget: 'dashboard',
  },
  hero: {
    welcomeHeadline: 'Welcome back',
    welcomeSubtitle: 'Live pipeline, delivery queue, and financial overview for your agency.',
    clientNotice: 'Review your active deliverables, approve completed tasks, and message your account team in iChat.',
  },
  menuItems: DEFAULT_MENU_ITEMS,
  dashboard: {
    widgets: DEFAULT_DASHBOARD_WIDGETS,
    kpiLabels: {
      activeClients: 'Active Clients',
      weightedPipeline: 'Weighted Pipeline',
      revenuePaid: 'Revenue Paid',
      overdueInvoices: 'Overdue Invoices',
      openTasks: 'Open Tasks',
      pendingApprovals: 'Pending Approvals',
    },
    quickLinks: [
      { id: 'ql_tasks', label: 'Review Tasks', description: 'Check deadlines & approvals', target: 'tasks' },
      { id: 'ql_ichat', label: 'Open iChat', description: 'Message team & clients', target: 'ichat' },
      { id: 'ql_finance', label: 'Billing & Invoices', description: 'Track payments & revenue', target: 'finance' },
    ],
  },
  permissions: DEFAULT_PERMISSIONS,
};
