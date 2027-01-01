import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Database,
  Flame,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  fetchDataStatus,
  fetchMysqlSchemaSql,
  testMysqlConnection,
  type DataStatusResponse,
} from '../../services/dataProviderService';
import { useToast } from '../ui/Toast';

export const ConnectionsPanel: React.FC = () => {
  const { showToast } = useToast();
  const [status, setStatus] = useState<DataStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [copyingSql, setCopyingSql] = useState(false);

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await fetchDataStatus();
      setStatus(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load connection status.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTestMysql = async () => {
    setTesting(true);
    try {
      const mysql = await testMysqlConnection();
      setStatus((prev) => (prev ? { ...prev, mysql } : prev));
      if (mysql.ok) {
        showToast(
          `MySQL ready (${mysql.presentTables.length}/${mysql.totalTables} tables verified)`,
          'success',
        );
      } else if (mysql.connected) {
        showToast(
          `Connected, ${mysql.missingTables.length} table(s) missing`,
          'info',
          'Import the SQL schema via phpMyAdmin.',
        );
      } else {
        showToast('MySQL not connected', 'error', mysql.error || 'Check server env vars.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Connection test failed.', 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleCopySql = async () => {
    setCopyingSql(true);
    try {
      const sql = await fetchMysqlSchemaSql();
      await navigator.clipboard.writeText(sql);
      showToast('cPanel MySQL schema copied to clipboard', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not copy SQL schema.', 'error');
    } finally {
      setCopyingSql(false);
    }
  };

  const isMysqlActive = status?.activeProvider === 'mysql';
  const mysql = status?.mysql;

  return (
    <div className="space-y-5">
      {/* Provider Overview Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Database className="w-4 h-4 text-accent shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Database &amp; AI Storage Connections
              </h3>
              {status && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    isMysqlActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                  }`}
                >
                  {isMysqlActive ? <Database className="w-3 h-3" /> : <Flame className="w-3 h-3" />}
                  {isMysqlActive ? 'Live cPanel MySQL' : 'Firebase Fallback'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Admin authentication always runs through verified Firebase Auth. CMS/CRM data and Admin AI config switch automatically based on <code className="font-mono">DB_PROVIDER</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleTestMysql()}
              disabled={testing || loading}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              {testing ? 'Checking...' : 'Check MySQL Readiness'}
            </button>
            <button
              type="button"
              onClick={() => void handleCopySql()}
              disabled={copyingSql}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-60"
            >
              <Copy className="w-3.5 h-3.5" />
              {copyingSql ? 'Copying...' : 'Copy SQL Schema'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-6 text-center text-xs text-slate-500">Checking provider readiness...</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Active Data Layer</p>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {isMysqlActive ? 'cPanel MySQL (Primary)' : 'Firebase (Fallback)'}
              </p>
              <p className="text-[11px] font-mono text-slate-500 mt-1">
                DB_PROVIDER={status?.activeProvider || 'firebase'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">MySQL Connection</p>
              <p
                className={`text-sm font-bold mt-0.5 flex items-center gap-1.5 ${
                  mysql?.connected
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {mysql?.connected ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" /> Connected
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4" /> Not Connected
                  </>
                )}
              </p>
              <p className="text-[11px] font-mono text-slate-500 mt-1 truncate">
                {mysql?.connected
                  ? `${mysql.database} · v${mysql.serverVersion}`
                  : mysql?.missingEnv?.length
                    ? `Missing: ${mysql.missingEnv.join(', ')}`
                    : mysql?.error || 'Set MYSQL_* env vars'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <p className="text-[11px] font-medium text-slate-500">AI Config Storage</p>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {status?.aiConfig.storage === 'mysql' ? 'MySQL settings table' : 'Server env fallback'}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {status?.aiConfig.encryptionKeyPersistent
                  ? 'Encrypted with SETTINGS_ENCRYPTION_KEY'
                  : 'Set SETTINGS_ENCRYPTION_KEY for persistent encryption'}
              </p>
            </div>
          </div>
        )}

        {mysql?.error && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            {mysql.error}
          </div>
        )}
      </div>

      {/* Allowlisted Table Verification Grid */}
      {status && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Allowlisted cPanel MySQL Tables ({mysql?.presentTables.length || 0}/{mysql?.totalTables || status.allowedTables.length})
            </h4>
            <span className="text-[11px] text-slate-500">
              Includes 404 logs alias (<code className="font-mono">not_found_logs</code>)
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {status.allowedTables.map((tableName) => {
              const present = mysql?.presentTables.includes(tableName);
              return (
                <div
                  key={tableName}
                  className={`px-3 py-2 rounded-xl border text-xs font-mono flex items-center justify-between gap-2 min-w-0 ${
                    present
                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <span className="truncate">{tableName}</span>
                  {present ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-700 shrink-0" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Security Boundaries Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Active cPanel Safety Boundaries
          </h4>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
          {[
            'Firebase Admin Auth required on every admin route',
            'Zero AI access to shell commands or server files',
            'Zero exposure of .env, DB passwords, or API keys to browser',
            'Parameterized SQL queries across allowlisted tables only',
            'Admin preview & approval required before AI applies changes',
            'Before/after snapshots saved for 1-click rollback & audit logs',
            'Image uploads validated by magic bytes (PNG/JPG/GIF/WebP, 8 MB max)',
            'Path traversal protection locked strictly inside /uploads/',
          ].map((rule) => (
            <div key={rule} className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              <span>{rule}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
