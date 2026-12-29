import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  Globe,
  Lock,
  Mail,
  Save,
  Shield,
  User,
} from 'lucide-react';
import { updateProfile } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  clampStr,
  listCollectionPage,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
  where,
  writeAuditLog,
} from '../../services/firestoreService';
import { useToast } from '../ui/Toast';
import { getEffectiveClientIds } from '../../utils/clientScope';
import {
  isOwnerOrAdminRole,
  isStaffRole,
  type CrmClient,
  type PreferredContact,
} from '../../types/crm';

const CONTACT_METHODS: PreferredContact[] = ['Email', 'iChat', 'WhatsApp', 'Phone'];

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Dhaka',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const ROLE_DESCRIPTIONS: Record<string, string> = {
  Owner: 'Full workspace ownership, security rules, billing, branding, and role management.',
  Admin: 'Manages workspace settings, team roles, templates, and day-to-day operations.',
  Manager: 'Oversees client delivery, projects, tasks, pipeline, and team coordination.',
  Sales: 'Manages leads, deals, proposals, and client onboarding pipelines.',
  'Team Member': 'Executes assigned tasks, logs billable hours, and collaborates in iChat.',
  Finance: 'Issues multi-currency invoices, records client payments, and tracks expenses.',
  Client: 'Creates projects, adds tasks, approves deliverables, views billing, and chats with the team.',
};

function sanitizeHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return trimmed.slice(0, 500);
    return null;
  } catch {
    return null;
  }
}

export const ProfileEditorPanel: React.FC = () => {
  const { profile, firebaseUser, refreshProfile } = useAuth();
  const { showToast } = useToast();

  const isStaff = profile ? isStaffRole(profile.role) : false;
  const isAdmin = profile ? isOwnerOrAdminRole(profile.role) : false;

  const [displayName, setDisplayName] = useState('');
  const [photoURL, setPhotoURL] = useState('');
  const [photoBroken, setPhotoBroken] = useState(false);
  const [phone, setPhone] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [country, setCountry] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [bio, setBio] = useState('');
  const [preferredContact, setPreferredContact] = useState<PreferredContact>('Email');

  // Staff fields
  const [department, setDepartment] = useState('');
  const [skills, setSkills] = useState('');
  const [availability, setAvailability] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');

  // Client fields
  const [companyName, setCompanyName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [industry, setIndustry] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [linkedClients, setLinkedClients] = useState<CrmClient[]>([]);

  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName || '');
    setPhotoURL(profile.photoURL || '');
    setPhotoBroken(false);
    setPhone(profile.phone || '');
    setJobTitle(profile.jobTitle || '');
    setCountry(profile.country || '');
    setTimezone(
      profile.timezone ||
        (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC') ||
        'UTC'
    );
    setBio(profile.bio || '');
    setPreferredContact(profile.preferredContact || 'Email');
    setDepartment(profile.department || (isStaffRole(profile.role) ? 'Agency' : ''));
    setSkills(profile.skills || '');
    setAvailability(profile.availability || '');
    setLinkedinUrl(profile.linkedinUrl || '');
    setCompanyName(profile.companyName || '');
    setWebsiteUrl(profile.websiteUrl || '');
    setIndustry(profile.industry || '');
    setBillingAddress(profile.billingAddress || '');
    setDirty(false);
  }, [profile]);

  useEffect(() => {
    const sliceIds = getEffectiveClientIds(profile);
    if (!profile || isStaffRole(profile.role) || sliceIds.length === 0) {
      setLinkedClients([]);
      return;
    }
    void listCollectionPage<CrmClient>(
      'crm_clients',
      [where('id', 'in', sliceIds)],
      10
    )
      .then((res) => setLinkedClients(res.items))
      .catch(() => {});
  }, [profile]);

  useEffect(() => {
    setPhotoBroken(false);
  }, [photoURL]);

  if (!profile) return null;

  const markDirty = <T,>(setter: React.Dispatch<React.SetStateAction<T>>) => (val: T) => {
    setter(val);
    setDirty(true);
  };

  const handleAutoDetectTimezone = () => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setTimezone(tz);
    setDirty(true);
    showToast('Timezone detected', 'info', tz);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = clampStr(displayName, 120);
    if (!cleanName) {
      showToast('Display name is required', 'error');
      return;
    }

    const cleanPhoto = sanitizeHttpsUrl(photoURL);
    if (cleanPhoto === null) {
      showToast('Invalid photo URL', 'error', 'Use an https:// image link or leave blank.');
      return;
    }

    const cleanLinkedin = isStaff ? sanitizeHttpsUrl(linkedinUrl) : '';
    if (isStaff && cleanLinkedin === null) {
      showToast('Invalid LinkedIn / portfolio URL', 'error', 'Use an https:// link or leave blank.');
      return;
    }

    const cleanWebsite = !isStaff ? sanitizeHttpsUrl(websiteUrl) : '';
    if (!isStaff && cleanWebsite === null) {
      showToast('Invalid website URL', 'error', 'Use an https:// link or leave blank.');
      return;
    }

    setSaving(true);
    try {
      const commonUpdates: Record<string, unknown> = {
        displayName: cleanName,
        photoURL: cleanPhoto,
        jobTitle: clampStr(jobTitle, 100),
        phone: clampStr(phone, 40),
        country: clampStr(country, 80),
        timezone: clampStr(timezone, 64),
        bio: clampStr(bio, 600),
        preferredContact,
        updatedAt: serverTimestamp(),
      };

      const roleUpdates: Record<string, unknown> = isStaff
        ? {
            ...commonUpdates,
            department: clampStr(department || 'Agency', 80),
            skills: clampStr(skills, 240),
            availability: clampStr(availability, 120),
            linkedinUrl: cleanLinkedin || '',
          }
        : {
            ...commonUpdates,
            companyName: clampStr(companyName, 140),
            websiteUrl: cleanWebsite || '',
            industry: clampStr(industry, 100),
            billingAddress: clampStr(billingAddress, 300),
          };

      await updateDocumentFields('crm_users', profile.uid, roleUpdates);

      // Sync public staff directory record so iChat/Tasks show updated name, dept & avatar
      if (isStaff) {
        await setDoc(
          doc(db, 'crm_staff_public', profile.uid),
          stripUndefined({
            uid: profile.uid,
            displayName: cleanName,
            role: profile.role,
            department: clampStr(department || 'Agency', 80),
            avatarUrl: cleanPhoto || '',
          })
        ).catch(() => {});
      }

      // Sync Firebase Auth profile display name / photo non-blocking
      if (auth.currentUser) {
        await updateProfile(auth.currentUser, {
          displayName: cleanName,
          ...(cleanPhoto ? { photoURL: cleanPhoto } : {}),
        }).catch(() => {});
      }

      await writeAuditLog({
        action: 'UPDATE_PROFILE',
        entityType: 'crm_users',
        entityId: profile.uid,
        summary: `Updated ${profile.role} profile (${cleanName}).`,
      });

      await refreshProfile();
      setDirty(false);
      showToast('Profile saved', 'success', 'Your updated details are now live.');
    } catch (err) {
      showToast('Could not save profile', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const timezoneOptions = COMMON_TIMEZONES.includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];

  const initials = (displayName || profile.displayName || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-5">
      {/* Profile Identity Header Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {photoURL && !photoBroken ? (
            <img
              src={photoURL}
              alt={displayName || profile.displayName}
              referrerPolicy="no-referrer"
              onError={() => setPhotoBroken(true)}
              className="w-16 h-16 rounded-full object-cover border-2 border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-full bg-slate-900 dark:bg-accent text-white text-lg font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {displayName || profile.displayName}
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-soft text-accent text-[11px] font-medium">
                <Shield className="w-3 h-3" />
                {profile.role}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 truncate">
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{profile.email}</span>
              {firebaseUser?.emailVerified && (
                <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                  Verified
                </span>
              )}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              {jobTitle || (isStaff ? department || 'Agency Team Member' : companyName || 'Client Account')}
              {country ? ` · ${country}` : ''}
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !dirty}
          className="inline-flex items-center justify-center gap-1.5 px-4 h-10 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50 shrink-0"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : dirty ? 'Save Profile' : 'Saved'}
        </button>
      </div>

      {/* Section 1: Personal & Contact Information (All Roles) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <User className="w-4 h-4 text-accent" />
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Personal &amp; Contact Details
          </h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Full Display Name *
            </label>
            <input
              required
              maxLength={120}
              value={displayName}
              onChange={(e) => markDirty(setDisplayName)(e.target.value)}
              placeholder="Your full name"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Profile Photo URL (HTTPS)
            </label>
            <input
              type="url"
              maxLength={500}
              value={photoURL}
              onChange={(e) => markDirty(setPhotoURL)(e.target.value)}
              placeholder="https://example.com/avatar.jpg"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Phone / WhatsApp
            </label>
            <input
              maxLength={40}
              value={phone}
              onChange={(e) => markDirty(setPhone)(e.target.value)}
              placeholder="+1 555 010 2030"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Preferred Contact Method
            </label>
            <select
              value={preferredContact}
              onChange={(e) => markDirty(setPreferredContact)(e.target.value as PreferredContact)}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {CONTACT_METHODS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Country / Location
            </label>
            <input
              maxLength={80}
              value={country}
              onChange={(e) => markDirty(setCountry)(e.target.value)}
              placeholder="United States"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Timezone
              </label>
              <button
                type="button"
                onClick={handleAutoDetectTimezone}
                className="text-[11px] font-medium text-accent hover:underline"
              >
                Auto-detect
              </button>
            </div>
            <select
              value={timezone}
              onChange={(e) => markDirty(setTimezone)(e.target.value)}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Short Bio
            </label>
            <textarea
              rows={3}
              maxLength={600}
              value={bio}
              onChange={(e) => markDirty(setBio)(e.target.value)}
              placeholder={
                isStaff
                  ? 'Brief intro about your role, focus areas, and how clients can best reach you...'
                  : 'Tell your agency team about your business goals and communication preferences...'
              }
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </div>
      </div>

      {/* Section 2: Role-Specific Profile Information */}
      {isStaff ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-accent" />
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Agency Team Profile ({profile.role})
              </h4>
            </div>
            <span className="text-[11px] text-slate-500">
              Name, department &amp; photo sync to iChat
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Job Title
              </label>
              <input
                maxLength={100}
                value={jobTitle}
                onChange={(e) => markDirty(setJobTitle)(e.target.value)}
                placeholder="e.g. SEO Strategist, Account Director"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Department
              </label>
              <input
                maxLength={80}
                value={department}
                onChange={(e) => markDirty(setDepartment)(e.target.value)}
                placeholder="e.g. Growth, SEO, Creative, Finance"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Working Hours / Availability
                </span>
              </label>
              <input
                maxLength={120}
                value={availability}
                onChange={(e) => markDirty(setAvailability)(e.target.value)}
                placeholder="Mon–Fri, 9:00 AM – 6:00 PM"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3 h-3" /> LinkedIn / Portfolio URL
                </span>
              </label>
              <input
                type="url"
                maxLength={300}
                value={linkedinUrl}
                onChange={(e) => markDirty(setLinkedinUrl)(e.target.value)}
                placeholder="https://linkedin.com/in/username"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Skills &amp; Specialties
              </label>
              <input
                maxLength={240}
                value={skills}
                onChange={(e) => markDirty(setSkills)(e.target.value)}
                placeholder="Technical SEO, Google Ads, Meta Ads, GA4, Content Strategy"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-accent" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Company &amp; Billing Profile
            </h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Company Name
              </label>
              <input
                maxLength={140}
                value={companyName}
                onChange={(e) => markDirty(setCompanyName)(e.target.value)}
                placeholder="Acme Growth Inc."
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Your Role / Position
              </label>
              <input
                maxLength={100}
                value={jobTitle}
                onChange={(e) => markDirty(setJobTitle)(e.target.value)}
                placeholder="e.g. Founder, Marketing Director"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Website URL (HTTPS)
              </label>
              <input
                type="url"
                maxLength={300}
                value={websiteUrl}
                onChange={(e) => markDirty(setWebsiteUrl)(e.target.value)}
                placeholder="https://yourcompany.com"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Industry
              </label>
              <input
                maxLength={100}
                value={industry}
                onChange={(e) => markDirty(setIndustry)(e.target.value)}
                placeholder="e.g. E-commerce, SaaS, Real Estate"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Billing / Business Address
              </label>
              <textarea
                rows={2}
                maxLength={300}
                value={billingAddress}
                onChange={(e) => markDirty(setBillingAddress)(e.target.value)}
                placeholder="Street, City, State/Province, Postal Code"
                className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Linked Client Workspaces
            </p>
            {linkedClients.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {linkedClients.map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <Building2 className="w-3 h-3 text-slate-500" />
                    {c.name}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No client workspace linked yet. Ask your agency admin to link your email under Team &amp; Audit.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Section 3: Account & Access (Read-only for security) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-500" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Account &amp; Role Access
            </h4>
          </div>
          <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            {profile.active ? 'Active Account' : 'Inactive'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
            <p className="text-slate-500">Sign-in Email</p>
            <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-all">
              {profile.email}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
            <p className="text-slate-500">Assigned Role</p>
            <p className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
              {profile.role}
            </p>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {ROLE_DESCRIPTIONS[profile.role] || 'Workspace role access.'}{' '}
          {isAdmin
            ? 'You can update team roles in Team & Audit and role permissions in Admin Control.'
            : 'Role and workspace assignments are managed by your agency administrator.'}
        </p>

        {dirty && (
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </div>
        )}
      </div>
    </form>
  );
};
