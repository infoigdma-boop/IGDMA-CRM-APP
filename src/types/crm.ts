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
export type WebsiteAuditStatus =
  | 'Pending Review'
  | 'In Review'
  | 'Audit Ready'
  | 'Proposal Sent'
  | 'Accepted'
  | 'Archived';
export type WorkReportStatus =
  | 'Requested'
  | 'In Progress'
  | 'Ready'
  | 'Delivered'
  | 'Archived';
export type WorkReportType =
  | 'Project Status'
  | 'Weekly Work Report'
  | 'Monthly Performance'
  | 'SEO & Traffic Report'
  | 'Ads & ROI Report'
  | 'Custom Deliverable';
export type ClientStatus = 'Onboarding' | 'Active' | 'Paused' | 'Churned';
export type ProjectStatus = 'Planning' | 'In Progress' | 'Review' | 'Completed' | 'On Hold';
export type ProjectApprovalStatus = 'Pending Approval' | 'Approved' | 'Rejected';
export type TaskStatus = 'To Do' | 'In Progress' | 'Client Review' | 'Done';
export type OrderStatus =
  | 'Pending Approval'
  | 'Accepted'
  | 'In Progress'
  | 'Delivered'
  | 'Revision Requested'
  | 'Completed'
  | 'Cancelled';
export type ApprovalStatus = 'Pending' | 'Approved' | 'Changes Requested';
export type ApprovalRequestStatus = 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
export type ApprovalRequestType =
  | 'client_project'
  | 'service_order'
  | 'project_major_change'
  | 'deal_major_change'
  | 'client_major_change'
  | 'finance_major_change'
  | 'delete_request';
export type ApprovalEntityType =
  | 'crm_projects'
  | 'crm_deals'
  | 'crm_clients'
  | 'crm_invoices'
  | 'crm_expenses'
  | 'crm_tasks';
export type InvoiceStatus = 'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Cancelled';
export type PaymentMethod =
  | 'Payoneer'
  | 'Bank Transfer'
  | 'Visa Card Transfer'
  | 'PayPal'
  | 'Stripe'
  | 'bKash'
  | 'Cash';
export type PaymentVerificationStatus = 'Pending Verification' | 'Verified' | 'Rejected';
export type ChatRoomType = 'channel' | 'dm' | 'client';

export type AppTab =
  | 'feed'
  | 'dashboard'
  | 'leads'
  | 'audits'
  | 'proposals'
  | 'deals'
  | 'clients'
  | 'services'
  | 'orders'
  | 'projects'
  | 'tasks'
  | 'reports'
  | 'workdiary'
  | 'finance'
  | 'timelogs'
  | 'files'
  | 'approvals'
  | 'team'
  | 'ichat'
  | 'notifications'
  | 'sheets'
  | 'admin'
  | 'client_ai'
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

export type PreferredContact = 'Email' | 'iChat' | 'WhatsApp' | 'Phone';

export interface CrmUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  clientIds: string[];
  department?: string;
  jobTitle?: string;
  phone?: string;
  country?: string;
  timezone?: string;
  bio?: string;
  skills?: string;
  availability?: string;
  linkedinUrl?: string;
  companyName?: string;
  websiteUrl?: string;
  industry?: string;
  billingAddress?: string;
  preferredContact?: PreferredContact;
  active: boolean;
  aiAssistantEnabled?: boolean;
  aiAssistantGrantedAt?: Timestamp | null;
  aiAssistantGrantedBy?: string;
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

export type PackageTierName = 'Basic' | 'Standard' | 'Pro';

export interface ServicePackageTier {
  tier: PackageTierName;
  name: string;
  priceUsd: number;
  deliveryDays: number;
  revisions: string;
  summary: string;
  features: string[];
}

export interface CrmService {
  id: string;
  name: string;
  category: string;
  defaultRateUsd: number;
  billingCycle: BillingCycle;
  description: string;
  active: boolean;
  tagline?: string;
  coverImageUrl?: string;
  deliveryDays?: number;
  revisions?: string;
  featured?: boolean;
  deliverables?: string[];
  tags?: string[];
  packages?: ServicePackageTier[];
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

export interface CrmOrder {
  id: string;
  orderNumber: string;
  serviceId: string;
  serviceName: string;
  packageTier?: PackageTierName;
  billingCycle: BillingCycle;
  clientId: string;
  projectId?: string;
  invoiceId?: string;
  orderedByUid: string;
  orderedByName: string;
  orderedByEmail: string;
  assignedManagerUid?: string;
  priceUsd: number;
  deliveryDays: number;
  dueDate: string;
  requirements?: string;
  deliveryNote?: string;
  deliveryUrl?: string;
  revisionNotes?: string;
  revisionsUsed: number;
  status: OrderStatus;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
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

export interface ContactChannelEntry {
  label: string;
  value: string;
  primary?: boolean;
}

export type LeadType = 'person' | 'business';
export type ClientAccountTier = 'Standard' | 'Growth' | 'VIP' | 'Enterprise';
export type ClientHealthStatus = 'Healthy' | 'Watch' | 'At Risk';

export interface CrmCompany {
  id: string;
  name: string;
  website?: string;
  industry?: string;
  companySize?: LeadCompanySize;
  country?: string;
  city?: string;
  address?: string;
  email?: string;
  phone?: string;
  emails?: ContactChannelEntry[];
  phones?: ContactChannelEntry[];
  linkedinUrl?: string;
  clientId?: string;
  leadIds?: string[];
  tags?: string[];
  notes?: string;
  ownerUid: string;
  updatedAt?: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface CrmContact {
  id: string;
  companyId: string;
  companyName?: string;
  profileType?: 'person' | 'business_contact';
  name: string;
  jobTitle?: string;
  role?: string;
  email: string;
  phone?: string;
  whatsapp?: string;
  emails?: ContactChannelEntry[];
  phones?: ContactChannelEntry[];
  linkedinUrl?: string;
  country?: string;
  city?: string;
  clientId?: string;
  leadIds?: string[];
  tags?: string[];
  notes?: string;
  ownerUid: string;
  updatedAt?: Timestamp | null;
  createdAt: Timestamp | null;
}

export type LeadAuthority = 'Decision Maker' | 'Champion' | 'Influencer' | 'Researcher';
export type LeadTimeline = 'Immediate' | 'This Quarter' | '3-6 Months' | 'Exploratory';
export type LeadServiceInterest =
  | 'SEO'
  | 'Paid Ads'
  | 'CRO'
  | 'Social Media'
  | 'Web Dev'
  | 'Full Funnel'
  | 'AI & Automation'
  | 'Other';
export type LeadCompanySize = '1-10' | '11-50' | '51-200' | '201+';

export interface CrmLead {
  id: string;
  leadType?: LeadType;
  name: string;
  companyName: string;
  email: string;
  phone?: string;
  emails?: ContactChannelEntry[];
  phones?: ContactChannelEntry[];
  contactId?: string;
  companyId?: string;
  convertedClientId?: string;
  convertedAt?: Timestamp | null;
  country?: string;
  city?: string;
  useCase?: string;
  tags?: string[];
  source: string;
  estMonthlyBudgetUsd: number;
  estTraffic?: number;
  status: LeadStatus;
  ownerUid: string;
  notes?: string;
  // Experienced Marketer Qualification (BANT, Attribution & Scoring)
  jobTitle?: string;
  websiteUrl?: string;
  industry?: string;
  companySize?: LeadCompanySize;
  serviceInterest?: LeadServiceInterest;
  painPoints?: string;
  budgetConfirmed?: boolean;
  authorityLevel?: LeadAuthority;
  timelineUrgency?: LeadTimeline;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  landingPage?: string;
  leadScore?: number;
  scoreOverride?: boolean;
  followUpDate?: string;
  disqualifiedReason?: string;
  updatedAt?: Timestamp | null;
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
  auditId?: string;
  clientEmail?: string;
  clientEmailLower?: string;
  clientName?: string;
  version: number;
  title: string;
  lineItems: LineItem[];
  totalUsd: number;
  status: ProposalStatus;
  notes?: string;
  validUntil?: string;
  clientFeedback?: string;
  sentAt?: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CrmWebsiteAudit {
  id: string;
  websiteUrl: string;
  email: string;
  emailLower: string;
  contactName?: string;
  clientNotes?: string;
  status: WebsiteAuditStatus;
  auditScore?: number;
  findingsSummary?: string;
  recommendations?: string;
  proposalId?: string;
  clientId?: string;
  reviewedByUid?: string;
  reviewedByName?: string;
  source?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CrmWorkReport {
  id: string;
  title: string;
  reportType: WorkReportType;
  periodLabel?: string;
  projectId?: string;
  projectName?: string;
  clientId?: string;
  clientName?: string;
  clientEmail: string;
  clientEmailLower: string;
  requestNotes?: string;
  summary?: string;
  highlights?: string;
  reportUrl?: string;
  status: WorkReportStatus;
  requestedByUid: string;
  requestedByName: string;
  preparedByUid?: string;
  preparedByName?: string;
  deliveredAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CrmClient {
  id: string;
  name: string;
  companyId?: string;
  primaryContactId?: string;
  primaryEmail: string;
  primaryPhone?: string;
  emails?: ContactChannelEntry[];
  phones?: ContactChannelEntry[];
  websiteUrl?: string;
  industry?: string;
  companySize?: LeadCompanySize;
  city?: string;
  billingAddress?: string;
  sourceLeadId?: string;
  accountTier?: ClientAccountTier;
  healthStatus?: ClientHealthStatus;
  accountManagerUid?: string;
  renewalDate?: string;
  tags?: string[];
  internalAdminNotes?: string;
  country: string;
  currency: Currency;
  status: ClientStatus;
  totalRetainerUsd: number;
  updatedAt?: Timestamp | null;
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

export type ProjectBillingType = 'fixed' | 'monthly' | 'hourly';
export type RoleRequestStatus = 'Pending' | 'Approved' | 'Rejected';
export type TimeSessionStatus = 'Active' | 'Paused' | 'Completed';

export interface CrmProject {
  id: string;
  clientId: string;
  name: string;
  serviceId?: string;
  status: ProjectStatus;
  approvalStatus?: ProjectApprovalStatus;
  approvalId?: string;
  approvalNote?: string;
  startDate: string;
  dueDate: string;
  budgetUsd: number;
  billingType?: ProjectBillingType;
  hourlyRateUsd?: number;
  weeklyHourLimit?: number;
  assignedMemberUids?: string[];
  screenshotsVisibleToClient?: boolean;
  screenshotFrequencyMin?: number;
  screenshotFrequencyMax?: number;
  managerUid: string;
  createdAt: Timestamp | null;
}

export interface CrmRoleRequest {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  requestedRole: UserRole;
  currentRole?: UserRole;
  message: string;
  source?: 'desktop_tracker' | 'web_app';
  status: RoleRequestStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CrmTimeSession {
  id: string;
  userUid: string;
  userName: string;
  userEmail: string;
  clientId: string;
  projectId: string;
  taskId?: string;
  memo: string;
  startedAt: Timestamp | null;
  endedAt?: Timestamp | null;
  durationMinutes: number;
  billable: boolean;
  hourlyRateSnapshot: number;
  avgActivityPercent: number;
  screenshotCount: number;
  status: TimeSessionStatus;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CrmScreenshot {
  id: string;
  sessionId: string;
  projectId: string;
  clientId: string;
  userUid: string;
  userName: string;
  storagePath: string;
  imageUrl: string;
  memo: string;
  activityPercent: number;
  activeApp: string;
  activeWindowTitle: string;
  slotMinutes: number;
  visibleToClient: boolean;
  flagged: boolean;
  deleted: boolean;
  deletedByUid?: string;
  capturedAt: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface CrmScreenshotImage {
  id: string;
  screenshotId: string;
  projectId: string;
  clientId: string;
  userUid: string;
  visibleToClient: boolean;
  mimeType: 'image/jpeg';
  imageBase64: string;
  createdAt: Timestamp | null;
}

export interface CrmApprovalRequest {
  id: string;
  type: ApprovalRequestType;
  action: 'create_project' | 'create' | 'update' | 'delete';
  entityType: ApprovalEntityType;
  entityId: string;
  clientId?: string;
  title: string;
  summary: string;
  previousValues?: Record<string, unknown>;
  proposedValues?: Record<string, unknown>;
  requestedByUid: string;
  requestedByName: string;
  requestedByEmail: string;
  requestedByRole: UserRole;
  status: ApprovalRequestStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  createdAt: Timestamp | null;
  reviewedAt?: Timestamp | null;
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
  createdBy?: string;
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
  status?: PaymentVerificationStatus;
  submittedByUid?: string;
  submittedByName?: string;
  payerEmail?: string;
  proofNote?: string;
  receiptUrl?: string;
  verifiedByUid?: string;
  verifiedByName?: string;
  rejectionNote?: string;
  updatedAt?: Timestamp | null;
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

export type NotificationCategory =
  | 'chat'
  | 'task'
  | 'approval'
  | 'project'
  | 'order'
  | 'team'
  | 'finance'
  | 'file'
  | 'announcement'
  | 'system';

export type NotificationEventKey =
  | 'chat_message'
  | 'task_created'
  | 'task_approval'
  | 'project_created'
  | 'order_placed'
  | 'order_updated'
  | 'approval_update'
  | 'user_invited'
  | 'invoice_sent'
  | 'payment_recorded'
  | 'file_shared'
  | 'feed_published'
  | 'admin_broadcast';

export type NotificationPriority = 'normal' | 'important' | 'urgent';
export type BroadcastTone = 'update' | 'important' | 'urgent' | 'celebration';

export interface NotificationSettings {
  emailEnabled: boolean;
  events: Record<NotificationEventKey, boolean>;
  updatedAt?: Timestamp | null;
  updatedBy?: string;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  emailEnabled: true,
  events: {
    chat_message: true,
    task_created: true,
    task_approval: true,
    project_created: true,
    order_placed: true,
    order_updated: true,
    approval_update: true,
    user_invited: true,
    invoice_sent: true,
    payment_recorded: true,
    file_shared: true,
    feed_published: true,
    admin_broadcast: true,
  },
};

export interface CrmNotification {
  id: string;
  recipientUid: string;
  title: string;
  body: string;
  read: boolean;
  linkTab?: AppTab;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  broadcastId?: string;
  targetRole?: string;
  actorUid?: string;
  actorName?: string;
  createdAt: Timestamp | null;
}

export interface CrmBroadcast {
  id: string;
  title: string;
  message: string;
  tone: BroadcastTone;
  targetRoles: UserRole[];
  targetUserUids?: string[];
  linkTab?: AppTab;
  sendInApp: boolean;
  sendEmail: boolean;
  recipientCount: number;
  emailSentCount: number;
  senderUid: string;
  senderName: string;
  senderEmail: string;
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
  'Contacted',
  'Qualified',
  'Converted',
  'Disqualified',
];

export const LEAD_AUTHORITIES: LeadAuthority[] = [
  'Decision Maker',
  'Champion',
  'Influencer',
  'Researcher',
];

export const LEAD_TIMELINES: LeadTimeline[] = [
  'Immediate',
  'This Quarter',
  '3-6 Months',
  'Exploratory',
];

export const LEAD_SERVICE_INTERESTS: LeadServiceInterest[] = [
  'SEO',
  'Paid Ads',
  'CRO',
  'Social Media',
  'Web Dev',
  'Full Funnel',
  'AI & Automation',
  'Other',
];

export const LEAD_COMPANY_SIZES: LeadCompanySize[] = ['1-10', '11-50', '51-200', '201+'];

export const LEAD_SOURCES = [
  'Inbound Web',
  'Google Ads',
  'Meta Ads',
  'LinkedIn',
  'Referral',
  'Cold Outreach',
  'Partner',
] as const;

export interface LeadScoreBreakdown {
  score: number;
  tier: 'Hot' | 'Warm' | 'Cold';
  bantCount: number;
  bantChecks: {
    budget: boolean;
    authority: boolean;
    need: boolean;
    timeline: boolean;
  };
  breakdown: {
    budget: number;
    authority: number;
    timeline: number;
    need: number;
    intent: number;
  };
}

export function computeLeadScore(lead: Partial<CrmLead>): LeadScoreBreakdown {
  const monthlyBudget = Math.max(0, Number(lead.estMonthlyBudgetUsd) || 0);
  let budgetPts = 0;
  if (monthlyBudget >= 10000) budgetPts = 25;
  else if (monthlyBudget >= 5000) budgetPts = 20;
  else if (monthlyBudget >= 2500) budgetPts = 15;
  else if (monthlyBudget >= 1000) budgetPts = 10;
  else if (monthlyBudget > 0) budgetPts = 5;
  if (lead.budgetConfirmed) budgetPts += 5;
  budgetPts = Math.min(30, budgetPts);

  const authorityPts =
    lead.authorityLevel === 'Decision Maker'
      ? 20
      : lead.authorityLevel === 'Champion'
        ? 14
        : lead.authorityLevel === 'Influencer'
          ? 10
          : lead.authorityLevel === 'Researcher'
            ? 4
            : 0;

  const timelinePts =
    lead.timelineUrgency === 'Immediate'
      ? 20
      : lead.timelineUrgency === 'This Quarter'
        ? 15
        : lead.timelineUrgency === '3-6 Months'
          ? 8
          : lead.timelineUrgency === 'Exploratory'
            ? 3
            : 0;

  let needPts = 0;
  if (lead.serviceInterest) needPts += 5;
  if (lead.painPoints && lead.painPoints.trim().length >= 12) needPts += 7;
  else if (lead.painPoints && lead.painPoints.trim().length > 0) needPts += 4;
  if (lead.websiteUrl && lead.websiteUrl.trim().length > 0) needPts += 3;
  needPts = Math.min(15, needPts);

  let intentPts = 0;
  const highIntentSources = new Set(['Inbound Web', 'Referral', 'Google Ads', 'Meta Ads', 'LinkedIn']);
  if (lead.source && highIntentSources.has(lead.source)) intentPts += 6;
  else if (lead.source) intentPts += 3;
  if ((lead.utmSource && lead.utmSource.trim()) || (lead.utmCampaign && lead.utmCampaign.trim())) {
    intentPts += 4;
  }
  const traffic = Math.max(0, Number(lead.estTraffic) || 0);
  if (traffic >= 10000) intentPts += 5;
  else if (traffic >= 1000) intentPts += 3;
  else if (traffic > 0) intentPts += 1;
  intentPts = Math.min(15, intentPts);

  const computed = Math.max(0, Math.min(100, budgetPts + authorityPts + timelinePts + needPts + intentPts));
  const finalScore =
    lead.scoreOverride && typeof lead.leadScore === 'number'
      ? Math.max(0, Math.min(100, Math.round(lead.leadScore)))
      : computed;

  const bantChecks = {
    budget: Boolean(lead.budgetConfirmed || monthlyBudget >= 1000),
    authority: Boolean(lead.authorityLevel),
    need: Boolean(lead.serviceInterest || (lead.painPoints && lead.painPoints.trim().length > 0)),
    timeline: Boolean(lead.timelineUrgency),
  };
  const bantCount =
    (bantChecks.budget ? 1 : 0) +
    (bantChecks.authority ? 1 : 0) +
    (bantChecks.need ? 1 : 0) +
    (bantChecks.timeline ? 1 : 0);

  const tier: 'Hot' | 'Warm' | 'Cold' =
    finalScore >= 70 ? 'Hot' : finalScore >= 40 ? 'Warm' : 'Cold';

  return {
    score: finalScore,
    tier,
    bantCount,
    bantChecks,
    breakdown: {
      budget: budgetPts,
      authority: authorityPts,
      timeline: timelinePts,
      need: needPts,
      intent: intentPts,
    },
  };
}

export const WEBSITE_AUDIT_STATUSES: WebsiteAuditStatus[] = [
  'Pending Review',
  'In Review',
  'Audit Ready',
  'Proposal Sent',
  'Accepted',
  'Archived',
];

export const WORK_REPORT_STATUSES: WorkReportStatus[] = [
  'Requested',
  'In Progress',
  'Ready',
  'Delivered',
  'Archived',
];

export const WORK_REPORT_TYPES: WorkReportType[] = [
  'Project Status',
  'Weekly Work Report',
  'Monthly Performance',
  'SEO & Traffic Report',
  'Ads & ROI Report',
  'Custom Deliverable',
];

export const TASK_STATUSES: TaskStatus[] = ['To Do', 'In Progress', 'Client Review', 'Done'];
export const ORDER_STATUSES: OrderStatus[] = [
  'Pending Approval',
  'Accepted',
  'In Progress',
  'Delivered',
  'Revision Requested',
  'Completed',
  'Cancelled',
];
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
  'Payoneer',
  'Bank Transfer',
  'Visa Card Transfer',
  'Stripe',
  'PayPal',
  'bKash',
  'Cash',
];

export type PaymentMilestonePlan =
  | 'Full Upfront'
  | '50% Upfront / 50% Delivery'
  | '30% Upfront / 70% Delivery'
  | 'Net Terms';

export type ServicePaymentOption = 'full' | 'milestone';

export interface PayoneerMethodConfig {
  enabled: boolean;
  label: string;
  accountEmail: string;
  accountHolderName: string;
  receivingBankDetails: string;
  paymentLinkUrl: string;
  instructions: string;
}

export interface BankTransferMethodConfig {
  enabled: boolean;
  label: string;
  accountHolderName: string;
  bankName: string;
  accountNumberOrIban: string;
  swiftBic: string;
  routingOrBranchCode: string;
  bankCountry: string;
  bankAddress: string;
  instructions: string;
}

export interface VisaTransferMethodConfig {
  enabled: boolean;
  label: string;
  recipientName: string;
  cardMaskOrTag: string;
  issuingBankOrNetwork: string;
  paymentLinkUrl: string;
  instructions: string;
}

export interface AgencyPaymentRules {
  milestonePlan: PaymentMilestonePlan;
  depositPercent: number;
  defaultDueDays: number;
  gracePeriodDays: number;
  lateFeePercent: number;
  minimumPaymentUsd: number;
  requireProofVerification: boolean;
  autoCreateInvoiceOnOrder: boolean;
  acceptedCurrencies: Currency[];
  policySummary: string;
}

export interface PaymentConfig {
  payoneer: PayoneerMethodConfig;
  bankTransfer: BankTransferMethodConfig;
  visaTransfer: VisaTransferMethodConfig;
  rules: AgencyPaymentRules;
  updatedAt?: Timestamp | null;
  updatedBy?: string;
}

export const DEFAULT_PAYMENT_CONFIG: PaymentConfig = {
  payoneer: {
    enabled: true,
    label: 'Payoneer',
    accountEmail: '',
    accountHolderName: '',
    receivingBankDetails: '',
    paymentLinkUrl: '',
    instructions: 'Send payment via Payoneer using the receiving email or Global Payment Service details above, then submit your Payoneer Transaction ID.',
  },
  bankTransfer: {
    enabled: true,
    label: 'Bank Transfer (Wire / Local)',
    accountHolderName: '',
    bankName: '',
    accountNumberOrIban: '',
    swiftBic: '',
    routingOrBranchCode: '',
    bankCountry: '',
    bankAddress: '',
    instructions: 'Include your Invoice Number in the transfer memo/reference and submit your wire reference once sent.',
  },
  visaTransfer: {
    enabled: true,
    label: 'Visa Card Transfer',
    recipientName: '',
    cardMaskOrTag: '',
    issuingBankOrNetwork: 'Visa Direct / Card Transfer',
    paymentLinkUrl: '',
    instructions: 'Complete the Visa card transfer via the recipient tag or checkout link, then submit your approval reference code.',
  },
  rules: {
    milestonePlan: 'Full Upfront',
    depositPercent: 100,
    defaultDueDays: 7,
    gracePeriodDays: 3,
    lateFeePercent: 0,
    minimumPaymentUsd: 50,
    requireProofVerification: true,
    autoCreateInvoiceOnOrder: true,
    acceptedCurrencies: ['USD', 'EUR', 'GBP', 'BDT'],
    policySummary:
      'Monthly Retainer Services: Month 1 is split into 50% upfront before kickoff and 50% after work completion (standard monthly retainer thereafter). All Other Services: Full upfront payment is prioritized to lock delivery schedule, with an optional 50/50 milestone payment available.',
  },
};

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
  | 'ai_assistant'
  | 'branding'
  | 'announcement'
  | 'notifications'
  | 'feed_groups'
  | 'app_updates'
  | 'menus'
  | 'dashboard'
  | 'services'
  | 'channels'
  | 'permissions'
  | 'payments'
  | 'smtp'
  | 'backup';

export interface ClientAppReleaseConfig {
  version: string;
  versionCode?: number;
  downloadUrl: string;
  releaseNotes?: string;
  updatedAt?: Timestamp | null;
  updatedBy?: string;
}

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
export type EditableRole = Exclude<UserRole, 'Owner'>;

export type RoleCapabilityKey =
  | 'manage_clients'
  | 'manage_projects'
  | 'create_tasks'
  | 'delete_tasks'
  | 'manage_invoices'
  | 'record_expenses'
  | 'start_chat'
  | 'share_files'
  | 'manage_services'
  | 'edit_cms'
  | 'manage_team'
  | 'manage_smtp';

export interface RoleCapabilityDef {
  key: RoleCapabilityKey;
  label: string;
  description: string;
  group: 'CRM & Delivery' | 'Finance' | 'Collaboration' | 'Administration';
  dbNote?: string;
}

export type FeedReactionType = 'like' | 'love' | 'celebrate' | 'support' | 'insightful';

export type FeedCategory =
  | 'Trend'
  | 'Business Tip'
  | 'SEO'
  | 'Paid Ads'
  | 'AI & Automation'
  | 'CRO'
  | 'Social Media';

export const FEED_CATEGORIES: FeedCategory[] = [
  'Trend',
  'Business Tip',
  'SEO',
  'Paid Ads',
  'AI & Automation',
  'CRO',
  'Social Media',
];

export type FeedPostStatus = 'Published' | 'Draft' | 'Archived';
export type AiContentMixType = 'Trend' | 'Business Tip' | 'Tactical';
export type AiFeedFrequency = 'daily' | 'twice_daily' | 'weekly';
export type AiFeedPostMode = 'auto_publish' | 'draft_review';

export interface FeedSource {
  title: string;
  url: string;
}

export interface FeedGroupConfig {
  id: string;
  label: string;
  order: number;
  visible: boolean;
  isDefault?: boolean;
}

export interface CrmClientPublicProfile {
  clientId: string;
  clientName: string;
  runningProjectCount: number;
  runningProjectTypes: string[];
  runningProjectTitles: string[];
  exactInvestedUsd: number;
  currency: Currency;
  updatedAt: Timestamp | null;
}

export interface FeedPost {
  id: string;
  authorUid: string;
  authorName: string;
  authorRole: 'Client' | 'Agency';
  authorPhotoUrl?: string;
  clientId?: string;
  clientName?: string;
  groupId: string;
  groupLabel: string;
  title?: string;
  summary?: string;
  body: string;
  category?: FeedCategory;
  contentType?: AiContentMixType;
  actionableTakeaway?: string;
  sources?: FeedSource[];
  tags?: string[];
  status?: FeedPostStatus;
  isAiGenerated?: boolean;
  aiModel?: string;
  imageUrls?: string[];
  projectType?: string;
  investedAmountUsd?: number;
  runningProjectCount?: number;
  pinned?: boolean;
  likesCount?: number;
  likedBy?: string[];
  reactionCount: number;
  reactionBreakdown?: Partial<Record<FeedReactionType, number>>;
  commentCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type CrmFeedPost = FeedPost;

export interface AiFeedConfig {
  id: string;
  enabled: boolean;
  postMode: AiFeedPostMode;
  frequency: AiFeedFrequency;
  dailyPostCount: number;
  postAsMainProfile: boolean;
  mainProfileUid?: string;
  mainProfileName?: string;
  mainProfilePhotoUrl?: string;
  lastRunDate?: string;
  postsCreatedToday?: number;
  contentMix: {
    trends: number;
    businessTips: number;
    tactical: number;
  };
  focusIndustries: string[];
  excludedDomains: string[];
  lastRunAt?: Timestamp | null;
  updatedAt: Timestamp | null;
  updatedBy?: string;
}

export const DEFAULT_AI_FEED_CONFIG: Omit<AiFeedConfig, 'updatedAt'> = {
  id: 'default',
  enabled: false,
  postMode: 'draft_review',
  frequency: 'daily',
  dailyPostCount: 1,
  postAsMainProfile: true,
  contentMix: {
    trends: 40,
    businessTips: 30,
    tactical: 30,
  },
  focusIndustries: ['E-commerce', 'SaaS & B2B', 'Local Service Businesses'],
  excludedDomains: [],
  lastRunAt: null,
};

export interface FreeAiModelInfo {
  id: string;
  label: string;
  provider: 'Google Gemini' | 'OpenRouter Free' | 'Groq Free' | 'Hugging Face Free' | 'GitHub Models';
  description: string;
  supportsSearch: boolean;
  available: boolean;
  envSecretName: string;
}

export interface AiFeedChatDraft {
  title: string;
  summary: string;
  body: string;
  category: FeedCategory;
  contentType: AiContentMixType;
  actionableTakeaway: string;
  tags: string[];
  sources: FeedSource[];
}

export interface AiFeedChatTurn {
  role: 'user' | 'assistant';
  content: string;
  modelLabel?: string;
  draftPost?: AiFeedChatDraft;
}

export interface AiRunLog {
  id: string;
  runAt: Timestamp | null;
  status: 'success' | 'skipped' | 'error';
  contentType?: AiContentMixType;
  category?: FeedCategory;
  postId?: string;
  postTitle?: string;
  postStatus?: FeedPostStatus;
  sourcesCount?: number;
  message: string;
  model?: string;
  trigger?: 'cron' | 'manual' | 'worker';
  durationMs?: number;
}

export interface CrmFeedComment {
  id: string;
  postId: string;
  authorUid: string;
  authorName: string;
  authorRole: 'Client' | 'Agency';
  authorPhotoUrl?: string;
  body: string;
  createdAt: Timestamp | null;
}

export interface CrmFeedReaction {
  uid: string;
  displayName: string;
  role: 'Client' | 'Agency';
  type: FeedReactionType;
  updatedAt: Timestamp | null;
}

export const DEFAULT_FEED_GROUPS: FeedGroupConfig[] = [
  { id: 'all', label: 'All', order: 0, visible: true, isDefault: true },
  { id: 'seo', label: 'SEO', order: 1, visible: true, isDefault: true },
  { id: 'paid_ads', label: 'Paid Ads', order: 2, visible: true, isDefault: true },
  { id: 'web_dev', label: 'Web Dev', order: 3, visible: true, isDefault: true },
  { id: 'design', label: 'Design', order: 4, visible: true, isDefault: true },
  { id: 'updates', label: 'Updates', order: 5, visible: true, isDefault: true },
];

export interface AdminCmsConfig {
  branding: BrandingConfig;
  announcement: AnnouncementConfig;
  hero: HeroConfig;
  menuItems: MenuItemConfig[];
  dashboard: DashboardConfig;
  permissions: Partial<Record<AppTab, UserRole[]>>;
  roleCapabilities?: Partial<Record<RoleCapabilityKey, UserRole[]>>;
  feedGroups?: FeedGroupConfig[];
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

export const EDITABLE_ROLES: EditableRole[] = [
  'Admin',
  'Manager',
  'Sales',
  'Team Member',
  'Finance',
  'Client',
];

export const ROLE_CAPABILITY_DEFS: RoleCapabilityDef[] = [
  {
    key: 'manage_clients',
    label: 'Create & Edit Clients',
    description: 'Add new client accounts, update retainers, and manage onboarding checklists.',
    group: 'CRM & Delivery',
    dbNote: 'Database write access: Owner, Admin, Manager, Sales',
  },
  {
    key: 'manage_projects',
    label: 'Create & Edit Projects',
    description: 'Launch new projects (clients scoped to their own account), edit timelines, and budgets.',
    group: 'CRM & Delivery',
    dbNote: 'Database create access: Staff & Client (own account)',
  },
  {
    key: 'create_tasks',
    label: 'Add Tasks',
    description: 'Create new tasks or submit task requests under assigned projects.',
    group: 'CRM & Delivery',
  },
  {
    key: 'delete_tasks',
    label: 'Delete Tasks',
    description: 'Permanently remove tasks from projects.',
    group: 'CRM & Delivery',
    dbNote: 'Database delete access: Owner, Admin, Manager, Sales',
  },
  {
    key: 'manage_invoices',
    label: 'Create Invoices & Payments',
    description: 'Issue client invoices, edit line items, and record received payments.',
    group: 'Finance',
    dbNote: 'Database write access: Owner, Admin, Finance',
  },
  {
    key: 'record_expenses',
    label: 'View & Log Expenses',
    description: 'View agency operating expenses and record vendor costs.',
    group: 'Finance',
    dbNote: 'Database access: Owner, Admin, Finance',
  },
  {
    key: 'start_chat',
    label: 'Start iChat Conversations',
    description: 'Open new direct messages, channels, or project support rooms.',
    group: 'Collaboration',
  },
  {
    key: 'share_files',
    label: 'Share Files & Links',
    description: 'Add deliverable links and creative assets to client workspaces.',
    group: 'Collaboration',
  },
  {
    key: 'manage_services',
    label: 'Manage Services & Templates',
    description: 'Create or edit agency catalog services and task blueprints.',
    group: 'Administration',
    dbNote: 'Database write access: Owner, Admin',
  },
  {
    key: 'edit_cms',
    label: 'Edit Branding & Site CMS',
    description: 'Publish logo, colors, announcement banner, menus, and dashboard layout.',
    group: 'Administration',
    dbNote: 'Database write access: Owner, Admin',
  },
  {
    key: 'manage_team',
    label: 'Manage Team Roles',
    description: 'Pre-assign workspace roles and link client accounts in Team & Audit.',
    group: 'Administration',
    dbNote: 'Database write access: Owner, Admin',
  },
  {
    key: 'manage_smtp',
    label: 'Manage Email & Templates',
    description: 'Configure SMTP notifications and edit company email templates.',
    group: 'Administration',
    dbNote: 'Database write access: Owner, Admin',
  },
];

export const DEFAULT_ROLE_CAPABILITIES: Record<RoleCapabilityKey, UserRole[]> = {
  manage_clients: ['Owner', 'Admin', 'Manager', 'Sales'],
  manage_projects: ['Owner', 'Admin', 'Manager', 'Sales', 'Client'],
  create_tasks: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  delete_tasks: ['Owner', 'Admin', 'Manager', 'Sales'],
  manage_invoices: ['Owner', 'Admin', 'Finance'],
  record_expenses: ['Owner', 'Admin', 'Finance'],
  start_chat: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  share_files: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  manage_services: ['Owner', 'Admin'],
  edit_cms: ['Owner', 'Admin'],
  manage_team: ['Owner', 'Admin'],
  manage_smtp: ['Owner', 'Admin'],
};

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
  { id: 'feed', label: 'Feed', section: 'Core', order: 0, visible: true, mobilePinned: true },
  { id: 'dashboard', label: 'Dashboard', section: 'Core', order: 1, visible: true, mobilePinned: false },
  { id: 'client_ai', label: 'AI Assistant', section: 'Core', order: 2, visible: true, mobilePinned: true },
  { id: 'ichat', label: 'iChat', section: 'Core', order: 3, visible: true, mobilePinned: true },
  { id: 'notifications', label: 'Notifications', section: 'Core', order: 4, visible: true, mobilePinned: false },
  { id: 'leads', label: 'Leads', section: 'Sales', order: 4, visible: true, mobilePinned: false },
  { id: 'audits', label: 'Website Audits', section: 'Sales', order: 5, visible: true, mobilePinned: false },
  { id: 'proposals', label: 'Proposals', section: 'Sales', order: 6, visible: true, mobilePinned: false },
  { id: 'deals', label: 'Deals', section: 'Sales', order: 7, visible: true, mobilePinned: false },
  { id: 'services', label: 'Services', section: 'Sales', order: 8, visible: true, mobilePinned: false },
  { id: 'orders', label: 'Orders', section: 'Sales', order: 9, visible: true, mobilePinned: false },
  { id: 'clients', label: 'Clients', section: 'Delivery', order: 10, visible: true, mobilePinned: false },
  { id: 'projects', label: 'Projects', section: 'Delivery', order: 11, visible: true, mobilePinned: true },
  { id: 'tasks', label: 'Tasks', section: 'Delivery', order: 12, visible: true, mobilePinned: true },
  { id: 'reports', label: 'Work Reports', section: 'Delivery', order: 13, visible: true, mobilePinned: false },
  { id: 'timelogs', label: 'Time Logs', section: 'Delivery', order: 14, visible: true, mobilePinned: false },
  { id: 'workdiary', label: 'Work Diary', section: 'Delivery', order: 15, visible: true, mobilePinned: false },
  { id: 'files', label: 'Files', section: 'Delivery', order: 16, visible: true, mobilePinned: false },
  { id: 'finance', label: 'Finance', section: 'Operations', order: 17, visible: true, mobilePinned: false },
  { id: 'approvals', label: 'Approvals', section: 'Operations', order: 18, visible: true, mobilePinned: false },
  { id: 'team', label: 'Team & Audit', section: 'Operations', order: 19, visible: true, mobilePinned: false },
  { id: 'sheets', label: 'Sheets Studio', section: 'Operations', order: 20, visible: true, mobilePinned: false },
  { id: 'admin', label: 'Admin Control', section: 'Administration', order: 21, visible: true, mobilePinned: false },
  { id: 'settings', label: 'Settings', section: 'Administration', order: 22, visible: true, mobilePinned: false },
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
  feed: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  dashboard: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  client_ai: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  ichat: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  notifications: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  leads: ['Owner', 'Admin', 'Manager', 'Sales'],
  audits: ['Owner', 'Admin', 'Manager', 'Sales', 'Client'],
  proposals: ['Owner', 'Admin', 'Manager', 'Sales', 'Client'],
  deals: ['Owner', 'Admin', 'Manager', 'Sales'],
  services: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  orders: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  clients: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  projects: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  tasks: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  reports: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  workdiary: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  timelogs: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance'],
  files: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  finance: ['Owner', 'Admin', 'Finance', 'Manager', 'Client'],
  approvals: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
  team: ['Owner', 'Admin'],
  sheets: ['Owner', 'Admin'],
  admin: ['Owner', 'Admin'],
  settings: ['Owner', 'Admin', 'Manager', 'Sales', 'Team Member', 'Finance', 'Client'],
};

export const DEFAULT_LOGO_URL = '/assets/aistudio/Glossy-Multicolor-Ribbon-Logo-1024x683_a1a24a51.png';

export const DEFAULT_ADMIN_CMS: AdminCmsConfig = {
  branding: {
    wordmark: 'IGDMA',
    agencyName: 'IGDMA — International Growth & Digital Marketing Agency',
    tagline: 'Agency CRM & Client Workspace',
    logoUrl: DEFAULT_LOGO_URL,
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
  roleCapabilities: DEFAULT_ROLE_CAPABILITIES,
  feedGroups: DEFAULT_FEED_GROUPS,
};
