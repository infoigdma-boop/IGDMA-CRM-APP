import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Briefcase,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  Lock,
  Mail,
  Save,
  Shield,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { updateProfile } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db, formatFirestoreErrorMessage } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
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
  processAvatarFileFromDevice,
  sanitizeProfilePhotoInput,
} from '../../utils/avatarImage';
import { ProfilePhotoActionModal } from './ProfilePhotoActionModal';
import { openSafeExternalUrl } from '../../utils/androidBridge';
import { StatusBadge } from '../ui/StatusBadge';
import {
  isOwnerOrAdminRole,
  isStaffRole,
  type CrmClient,
  type CrmStaffPublic,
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

function sanitizeOptionalWebsiteUrl(raw: string): string | null {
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

export interface ProfileEditorPanelProps {
  onOpenClientAccount?: () => void;
  hideClientWorkspaceCard?: boolean;
}

export const ProfileEditorPanel: React.FC<ProfileEditorPanelProps> = ({
  onOpenClientAccount,
  hideClientWorkspaceCard = false,
}) => {
  const { profile, firebaseUser, refreshProfile } = useAuth();
  const { formatMoney, formatDate } = useTheme();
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
  const [staffPublic, setStaffPublic] = useState<CrmStaffPublic[]>([]);

  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const displayNameInputRef = useRef<HTMLInputElement | null>(null);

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
      setStaffPublic([]);
      return;
    }
    void listCollectionPage<CrmClient>(
      'crm_clients',
      [where('id', 'in', sliceIds)],
      10
    )
      .then((res) => setLinkedClients(res.items))
      .catch(() => {});
    void listCollectionPage<CrmStaffPublic>('crm_staff_public', [], 50)
      .then((res) => setStaffPublic(res.items))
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

  const persistAvatarPhoto = async (nextPhotoValue: string) => {
    setUploadingPhoto(true);
    try {
      await updateDocumentFields('crm_users', profile.uid, {
        photoURL: nextPhotoValue,
        updatedAt: serverTimestamp(),
      });

      if (isStaff) {
        await setDoc(
          doc(db, 'crm_staff_public', profile.uid),
          stripUndefined({
            uid: profile.uid,
            displayName: clampStr(displayName || profile.displayName, 120),
            role: profile.role,
            department: clampStr(department || profile.department || 'Agency', 80),
            avatarUrl: nextPhotoValue,
          }),
        ).catch(() => {});
      }

      if (auth.currentUser && (!nextPhotoValue || nextPhotoValue.startsWith('https://'))) {
        await updateProfile(auth.currentUser, {
          photoURL: nextPhotoValue || null,
        }).catch(() => {});
      }

      setPhotoURL(nextPhotoValue);
      setPhotoBroken(false);
      await refreshProfile();
      showToast(
        nextPhotoValue ? 'Profile picture updated' : 'Profile picture removed',
        'success',
      );
    } catch (err) {
      showToast(
        'Could not update profile picture',
        'error',
        formatFirestoreErrorMessage(err, 'Please try again.'),
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePhotoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingPhoto(true);
    try {
      const processed = await processAvatarFileFromDevice(file);
      setShowUrlInput(false);
      await persistAvatarPhoto(processed);
    } catch (err) {
      setUploadingPhoto(false);
      showToast(
        'Could not upload photo',
        'error',
        formatFirestoreErrorMessage(err, 'Please try another JPG, PNG, or WebP image.'),
      );
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = clampStr(displayName, 120);
    if (!cleanName) {
      showToast('Display name is required', 'error');
      return;
    }

    const cleanPhoto = sanitizeProfilePhotoInput(photoURL);
    if (cleanPhoto === null) {
      showToast('Invalid photo', 'error', 'Upload a photo from your device or use an https:// image link.');
      return;
    }

    const cleanLinkedin = isStaff ? sanitizeOptionalWebsiteUrl(linkedinUrl) : '';
    if (isStaff && cleanLinkedin === null) {
      showToast('Invalid LinkedIn / portfolio URL', 'error', 'Use an https:// link or leave blank.');
      return;
    }

    const cleanWebsite = !isStaff ? sanitizeOptionalWebsiteUrl(websiteUrl) : '';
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

      // Sync Firebase Auth profile display name / https photo non-blocking
      if (auth.currentUser) {
        await updateProfile(auth.currentUser, {
          displayName: cleanName,
          ...(cleanPhoto && cleanPhoto.startsWith('https://') ? { photoURL: cleanPhoto } : {}),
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
      showToast('Could not save profile', 'error', formatFirestoreErrorMessage(err));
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
      {/* Hidden device image picker (works on Web + iClient Android APK) */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handlePhotoFileSelected(e)}
        className="hidden"
      />

      <ProfilePhotoActionModal
        open={photoMenuOpen}
        onClose={() => setPhotoMenuOpen(false)}
        onEditProfile={() => {
          setPhotoMenuOpen(false);
          window.setTimeout(() => {
            displayNameInputRef.current?.focus();
            displayNameInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 80);
        }}
      />

      {/* Profile Identity Header Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            disabled={uploadingPhoto}
            onClick={() => setPhotoMenuOpen(true)}
            aria-label="See, upload, or edit profile picture"
            className="relative group shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {photoURL && !photoBroken ? (
              <img
                src={photoURL}
                alt={displayName || profile.displayName}
                referrerPolicy="no-referrer"
                onError={() => setPhotoBroken(true)}
                className="w-16 h-16 rounded-full object-cover border-2 border-slate-200 dark:border-slate-700"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-slate-900 dark:bg-accent text-white text-lg font-semibold flex items-center justify-center">
                {initials}
              </div>
            )}
            <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-blue-600 text-white border-2 border-white dark:border-slate-900 flex items-center justify-center shadow-xs group-hover:bg-blue-700 transition-colors">
              <Camera className="w-3.5 h-3.5" />
            </span>
          </button>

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
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-60 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo'}</span>
              </button>
              {photoURL && (
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => void persistAvatarPhoto('')}
                  className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving || !dirty}
          className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium disabled:opacity-50 shrink-0"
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
              ref={displayNameInputRef}
              required
              maxLength={120}
              value={displayName}
              onChange={(e) => markDirty(setDisplayName)(e.target.value)}
              placeholder="Your full name"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Profile Picture
              </label>
              <button
                type="button"
                onClick={() => setShowUrlInput((prev) => !prev)}
                className="text-[11px] font-medium text-accent hover:underline"
              >
                {showUrlInput ? 'Hide URL field' : 'Or use HTTPS link'}
              </button>
            </div>
            {showUrlInput ? (
              <input
                type="url"
                maxLength={600}
                value={photoURL.startsWith('data:') ? '' : photoURL}
                onChange={(e) => markDirty(setPhotoURL)(e.target.value)}
                placeholder="https://example.com/avatar.jpg"
                className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            ) : (
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => photoInputRef.current?.click()}
                className="w-full h-10 px-3 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between gap-2 transition-colors disabled:opacity-60"
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <Camera className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="truncate">
                    {uploadingPhoto
                      ? 'Processing photo...'
                      : photoURL
                        ? 'Change photo from device'
                        : 'Upload photo from your device'}
                  </span>
                </span>
                <span className="text-[11px] text-slate-500 shrink-0">Browse</span>
              </button>
            )}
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

          {!hideClientWorkspaceCard && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Executive Client Account Summary ({linkedClients.length})
                </p>
                {onOpenClientAccount && linkedClients.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenClientAccount}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-[11px] font-semibold transition-colors"
                  >
                    <span>Open Full Client 360° Workspace</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {linkedClients.length > 0 ? (
                <div className="space-y-3">
                  {linkedClients.map((c) => {
                    const mgr = c.accountManagerUid
                      ? staffPublic.find((s) => s.uid === c.accountManagerUid)
                      : undefined;
                    const tierTone =
                      c.accountTier === 'Enterprise' || c.accountTier === 'VIP'
                        ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800'
                        : 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700';
                    const healthTone =
                      c.healthStatus === 'At Risk'
                        ? 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
                        : c.healthStatus === 'Watch'
                          ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
                          : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800';
                    return (
                      <div
                        key={c.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                            <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                              {c.name}
                            </span>
                            <StatusBadge status={c.status} />
                            <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${tierTone}`}>
                              {c.accountTier || 'Standard'}
                            </span>
                            <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${healthTone}`}>
                              {c.healthStatus || 'Healthy'}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-slate-100">
                            {formatMoney(c.totalRetainerUsd, c.currency)} / mo
                          </span>
                        </div>

                        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                          <div>
                            <dt className="text-slate-500">Account Manager</dt>
                            <dd className="text-slate-900 dark:text-slate-100 font-medium mt-0.5 flex items-center gap-1.5 truncate">
                              {mgr ? (
                                <>
                                  {mgr.avatarUrl ? (
                                    <img
                                      src={mgr.avatarUrl}
                                      alt={mgr.displayName}
                                      referrerPolicy="no-referrer"
                                      className="w-4 h-4 rounded-full object-cover shrink-0"
                                    />
                                  ) : (
                                    <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                                      {mgr.displayName.slice(0, 1).toUpperCase()}
                                    </span>
                                  )}
                                  <span className="truncate">{mgr.displayName}</span>
                                </>
                              ) : (
                                'Unassigned'
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Industry &amp; Size</dt>
                            <dd className="text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                              {[c.industry, c.companySize].filter(Boolean).join(' · ') || '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Renewal Date</dt>
                            <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                              {c.renewalDate ? formatDate(c.renewalDate) : '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Website</dt>
                            <dd className="mt-0.5 truncate">
                              {c.websiteUrl ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openSafeExternalUrl(
                                      /^https?:\/\//i.test(c.websiteUrl!)
                                        ? c.websiteUrl!
                                        : `https://${c.websiteUrl!}`,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline truncate"
                                >
                                  <span className="truncate">
                                    {c.websiteUrl.replace(/^https?:\/\//i, '')}
                                  </span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </button>
                              ) : (
                                '—'
                              )}
                            </dd>
                          </div>
                        </dl>

                        {c.tags && c.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {c.tags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No client workspace linked yet. Ask your agency admin to link your email under Team &amp; Audit.
                </p>
              )}
            </div>
          )}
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
