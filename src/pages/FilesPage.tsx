import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useSiteConfig } from '../context/SiteConfigContext';
import {
  clampStr,
  createDocumentWithId,
  deleteDocumentById,
  listCollectionPage,
  makeId,
  serverTimestamp,
  where,
} from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';
import { getEffectiveClientIds } from '../utils/clientScope';
import { isStaffRole, type CrmClient, type CrmFile, type CrmProject } from '../types/crm';

function isSafeUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export const FilesPage: React.FC = () => {
  const { profile } = useAuth();
  const { formatDate } = useTheme();
  const { hasCapability } = useSiteConfig();
  const { showToast } = useToast();
  const canShareFiles = profile ? hasCapability('share_files', profile.role) : false;

  const [files, setFiles] = useState<CrmFile[]>([]);
  const [clients, setClients] = useState<CrmClient[]>([]);
  const [projects, setProjects] = useState<CrmProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [form, setForm] = useState({
    clientId: '',
    projectId: '',
    name: '',
    fileUrl: '',
    mimeType: 'Google Drive Link',
  });

  const loadData = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    try {
      if (isStaffRole(profile.role)) {
        const [fRes, cRes, pRes] = await Promise.all([
          listCollectionPage<CrmFile>('crm_files', [], 50),
          listCollectionPage<CrmClient>('crm_clients', [], 50),
          listCollectionPage<CrmProject>('crm_projects', [], 50),
        ]);
        setFiles(fRes.items);
        setClients(cRes.items);
        setProjects(pRes.items);
      } else {
        const ids = getEffectiveClientIds(profile);
        if (ids.length > 0) {
          const [fRes, cRes, pRes] = await Promise.all([
            listCollectionPage<CrmFile>('crm_files', [where('clientId', 'in', ids)], 50),
            listCollectionPage<CrmClient>('crm_clients', [where('id', 'in', ids)], 25),
            listCollectionPage<CrmProject>('crm_projects', [where('clientId', 'in', ids)], 25),
          ]);
          setFiles(fRes.items);
          setClients(cRes.items);
          setProjects(pRes.items);
        } else {
          setFiles([]);
        }
      }
    } catch (err) {
      showToast('Failed to load files', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !form.clientId || !canShareFiles) return;
    if (!isSafeUrl(form.fileUrl.trim())) {
      showToast('Invalid URL', 'error', 'Enter a valid https:// link.');
      return;
    }
    const id = makeId('file');
    try {
      await createDocumentWithId('crm_files', id, {
        id,
        clientId: form.clientId,
        projectId: form.projectId || undefined,
        name: clampStr(form.name, 200),
        fileUrl: clampStr(form.fileUrl, 1000),
        mimeType: clampStr(form.mimeType, 120),
        uploadedBy: profile.uid,
        createdAt: serverTimestamp(),
      });
      const targetClient = clients.find((c) => c.id === form.clientId);
      const targetProject = projects.find((p) => p.id === form.projectId);
      const staffSender = isStaffRole(profile.role);
      void notifyActivity({
        eventType: 'file_shared',
        category: 'file',
        title: `New shared file: ${clampStr(form.name, 90)}`,
        body: `${profile.displayName} shared "${form.name}" (${form.mimeType || 'Link'})${targetProject ? ` under ${targetProject.name}` : ''}.`,
        linkTab: 'files',
        actorUid: profile.uid,
        actorName: profile.displayName,
        notifyAgencyLeadership: !staffSender,
        recipientEmails: staffSender && targetClient?.primaryEmail ? [targetClient.primaryEmail] : undefined,
        clientName: targetClient?.name,
        projectName: targetProject?.name,
      });
      setModalOpen(false);
      showToast('File link saved', 'success');
      await loadData();
    } catch (err) {
      showToast('Save failed', 'error', err instanceof Error ? err.message : undefined);
    }
  };

  const clientName = (id: string) => {
    const c = clients.find((x) => x.id === id);
    if (!c) return id;
    return c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name;
  };
  const projectName = (id?: string) => (id ? projects.find((p) => p.id === id)?.name || '' : '');

  const columns: ColumnDef<CrmFile>[] = [
    {
      key: 'name',
      header: 'Asset Name',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{r.name}</p>
          <p className="text-xs text-slate-500">
            {clientName(r.clientId)}
            {projectName(r.projectId) ? ` · ${projectName(r.projectId)}` : ''}
          </p>
        </div>
      ),
    },
    { key: 'type', header: 'Format', render: (r) => <span className="text-xs text-slate-500">{r.mimeType || 'Link'}</span> },
    { key: 'created', header: 'Added', render: (r) => <span className="font-mono text-xs text-slate-500">{formatDate(r.createdAt)}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          {isSafeUrl(r.fileUrl) && (
            <a
              href={r.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg"
              aria-label="Open file"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          {profile && (r.uploadedBy === profile.uid || profile.role === 'Owner' || profile.role === 'Admin') && (
            <button
              type="button"
              onClick={() => void deleteDocumentById('crm_files', r.id).then(() => loadData())}
              className="p-2 text-slate-400 hover:text-rose-600"
              aria-label="Delete file"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Share Google Drive, Figma, Loom, or Dropbox asset links scoped per client.
        </p>
        {canShareFiles && (
          <button
            type="button"
            onClick={() => {
              setForm({
                clientId: clients[0]?.id || '',
                projectId: '',
                name: '',
                fileUrl: '',
                mimeType: 'Google Drive Link',
              });
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add File Link
          </button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={files}
        loading={loading}
        emptyTitle="No shared files yet"
        emptyDescription="Attach deliverable folders, creative briefs, and reports."
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add Shared Asset Link"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" form="file-form" className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white">
              Save Link
            </button>
          </>
        }
      >
        <form id="file-form" onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client</label>
            <select
              required
              value={form.clientId}
              onChange={(e) => setForm({ ...form, clientId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">Select client...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.primaryEmail ? `${c.name} (${c.primaryEmail})` : c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Project (optional)</label>
            <select
              value={form.projectId}
              onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">General client folder</option>
              {projects.filter((p) => p.clientId === form.clientId).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Display Name</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Q1 Creative Assets & Brand Deck"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Asset URL (HTTPS)</label>
            <input
              type="url"
              required
              value={form.fileUrl}
              onChange={(e) => setForm({ ...form, fileUrl: e.target.value })}
              placeholder="https://drive.google.com/..."
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Format Label</label>
            <input
              value={form.mimeType}
              onChange={(e) => setForm({ ...form, mimeType: e.target.value })}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
