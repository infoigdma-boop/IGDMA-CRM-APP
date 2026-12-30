import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Eye,
  Pencil,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { updateProfile } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import {
  auth,
  db,
  formatFirestoreErrorMessage,
} from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  clampStr,
  serverTimestamp,
  stripUndefined,
  updateDocumentFields,
} from '../../services/firestoreService';
import { useToast } from '../ui/Toast';
import { processAvatarFileFromDevice } from '../../utils/avatarImage';
import { isStaffRole } from '../../types/crm';

interface ProfilePhotoActionModalProps {
  open: boolean;
  onClose: () => void;
  onEditProfile?: () => void;
}

export const ProfilePhotoActionModal: React.FC<ProfilePhotoActionModalProps> = ({
  open,
  onClose,
  onEditProfile,
}) => {
  const { profile, refreshProfile } = useAuth();
  const { showToast } = useToast();

  const [viewMode, setViewMode] = useState<'menu' | 'see'>('menu');
  const [uploading, setUploading] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setViewMode('menu');
      setImgBroken(false);
    }
  }, [open, profile?.photoURL]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !profile) return null;

  const isStaff = isStaffRole(profile.role);
  const hasPhoto = Boolean(profile.photoURL) && !imgBroken;
  const initials = (profile.displayName || profile.email || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  const saveAvatarValue = async (nextPhotoValue: string) => {
    setUploading(true);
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
            displayName: clampStr(profile.displayName, 120),
            role: profile.role,
            department: clampStr(profile.department || 'Agency', 80),
            avatarUrl: nextPhotoValue,
          }),
        ).catch(() => {});
      }

      if (auth.currentUser && (!nextPhotoValue || nextPhotoValue.startsWith('https://'))) {
        await updateProfile(auth.currentUser, {
          photoURL: nextPhotoValue || null,
        }).catch(() => {});
      }

      setImgBroken(false);
      await refreshProfile();
      showToast(
        nextPhotoValue ? 'Profile picture updated' : 'Profile picture removed',
        'success',
      );
      if (nextPhotoValue) {
        onClose();
      }
    } catch (err) {
      showToast(
        'Could not update profile picture',
        'error',
        formatFirestoreErrorMessage(err, 'Please try again.'),
      );
    } finally {
      setUploading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    try {
      const processed = await processAvatarFileFromDevice(file);
      await saveAvatarValue(processed);
    } catch (err) {
      setUploading(false);
      showToast(
        'Could not upload photo',
        'error',
        formatFirestoreErrorMessage(err, 'Please choose another JPG, PNG, or WebP photo.'),
      );
    }
  };

  const handleEditClick = () => {
    try {
      sessionStorage.setItem('igdma_settings_tab', 'profile');
    } catch {
      // Ignore storage errors
    }
    onClose();
    onEditProfile?.();
  };

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Profile picture options"
        className="no-print fixed inset-0 z-[95] bg-slate-950/65 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !uploading) onClose();
        }}
      >
        <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-2xl shadow-2xl overflow-hidden safe-bottom">
          {/* Header */}
          <div className="px-5 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {viewMode === 'see' && (
                <button
                  type="button"
                  onClick={() => setViewMode('menu')}
                  aria-label="Back to photo options"
                  className="min-w-[36px] min-h-[36px] -ml-1.5 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {viewMode === 'see' ? 'Profile Photo' : 'Profile Picture'}
              </h2>
            </div>
            <button
              type="button"
              disabled={uploading}
              onClick={onClose}
              aria-label="Close profile picture menu"
              className="min-w-[40px] min-h-[40px] -mr-2 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {viewMode === 'see' ? (
            <div className="p-5 flex flex-col items-center space-y-4">
              {hasPhoto ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setImgBroken(true)}
                  className="w-56 h-56 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shadow-sm"
                />
              ) : (
                <div className="w-44 h-44 rounded-full bg-slate-900 dark:bg-blue-600 text-white text-4xl font-display font-bold flex items-center justify-center">
                  {initials}
                </div>
              )}
              <div className="text-center">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {profile.displayName}
                </p>
                {!hasPhoto && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    No profile photo uploaded yet.
                  </p>
                )}
              </div>
              <div className="w-full grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploading ? 'Uploading...' : 'Upload New'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleEditClick}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Profile</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="p-4 space-y-3">
              {/* Identity summary */}
              <div className="flex items-center gap-3.5 px-1 pb-2">
                {hasPhoto ? (
                  <img
                    src={profile.photoURL}
                    alt={profile.displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setImgBroken(true)}
                    className="w-14 h-14 rounded-full object-cover border-2 border-slate-200 dark:border-slate-700 shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-slate-900 dark:bg-blue-600 text-white text-base font-bold flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {profile.displayName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {profile.email}
                  </p>
                </div>
              </div>

              {/* Action buttons: See, Upload, Edit */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setViewMode('see')}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 text-left transition-colors"
                >
                  <span className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                    <Eye className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      See Profile Photo
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      View your current avatar full size
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/35 hover:bg-blue-100/70 dark:hover:bg-blue-950/55 flex items-center gap-3 text-left transition-colors disabled:opacity-60"
                >
                  <span className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                    <Camera className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {uploading ? 'Uploading photo...' : 'Upload Photo from Device'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Choose an image from gallery or files
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={uploading}
                  onClick={handleEditClick}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 text-left transition-colors disabled:opacity-60"
                >
                  <span className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                    <Pencil className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Edit Profile Details
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Update name, contact info, bio &amp; photo link
                    </p>
                  </div>
                </button>

                {hasPhoto && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => void saveAvatarValue('')}
                    className="w-full min-h-[44px] px-4 rounded-2xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Current Photo</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
};
