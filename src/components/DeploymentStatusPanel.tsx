import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  GitBranch,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  Terminal,
  XCircle,
} from 'lucide-react';

interface EnvironmentSnapshot {
  label: string;
  branch: string;
  version: string;
  buildNumber: number | null;
  headSha: string;
  headMessage: string;
  headDate: string;
  publishedAt: string;
  sizeMb: number | null;
  apkUrl: string;
  lastRunStatus: string | null;
  lastRunConclusion: string | null;
  lastWorkflow: string | null;
  sameBuildAsMain?: boolean;
  branchBehindMain?: boolean;
}

interface PipelineRunItem {
  id: number;
  runNumber: number;
  workflowName: string;
  displayTitle: string;
  branch: string;
  environment: string;
  event: string;
  status: string;
  conclusion: string | null;
  commitSha: string;
  actor: string;
  createdAt: string;
  updatedAt: string;
  durationSeconds: number | null;
  htmlUrl: string;
}

interface PipelineJobStep {
  number: number;
  name: string;
  status: string;
  conclusion: string | null;
  durationSeconds: number | null;
}

interface PipelineJob {
  id: number;
  name: string;
  runnerName: string;
  status: string;
  conclusion: string | null;
  startedAt: string;
  completedAt: string;
  durationSeconds: number | null;
  htmlUrl: string;
  steps: PipelineJobStep[];
}

interface DeploymentStatusPayload {
  ok: boolean;
  fetchedAt: string;
  repo: string;
  tokenAuthenticated: boolean;
  activeEnvironment: 'all' | 'main' | 'beta';
  warning?: string | null;
  environments: {
    main: EnvironmentSnapshot;
    beta: EnvironmentSnapshot;
  };
  summary: {
    totalRuns: number;
    successCount: number;
    failureCount: number;
    cancelledCount: number;
    inProgressCount: number;
    successRatePct: number | null;
    avgDurationSeconds: number | null;
  };
  runs: PipelineRunItem[];
}

interface DeploymentStatusPanelProps {
  adminBearerToken: string;
  onTokenChange: (token: string) => void;
  onOpenPublisher?: () => void;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (mins < 60) return `${mins}m ${String(rem).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function formatTimestamp(iso: string): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRelativeTime(iso: string): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function resolveRunOutcome(status: string | null, conclusion: string | null): {
  key: 'success' | 'failure' | 'running' | 'cancelled';
  label: string;
  textClass: string;
} {
  if (status === 'in_progress' || status === 'queued' || status === 'waiting') {
    return { key: 'running', label: status === 'queued' ? 'Queued' : 'In Progress', textClass: 'text-amber-400' };
  }
  if (conclusion === 'success') {
    return { key: 'success', label: 'Success', textClass: 'text-emerald-400' };
  }
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'startup_failure') {
    return { key: 'failure', label: conclusion === 'timed_out' ? 'Timed Out' : 'Failed', textClass: 'text-red-400' };
  }
  if (conclusion === 'cancelled' || conclusion === 'skipped') {
    return { key: 'cancelled', label: conclusion === 'skipped' ? 'Skipped' : 'Cancelled', textClass: 'text-slate-400' };
  }
  return { key: 'cancelled', label: conclusion || status || 'Unknown', textClass: 'text-slate-400' };
}

function OutcomeIcon({ outcome }: { outcome: 'success' | 'failure' | 'running' | 'cancelled' }) {
  if (outcome === 'success') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />;
  if (outcome === 'failure') return <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" aria-hidden="true" />;
  if (outcome === 'running') return <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" aria-hidden="true" />;
  return <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />;
}

export const DeploymentStatusPanel: React.FC<DeploymentStatusPanelProps> = ({
  adminBearerToken,
  onTokenChange,
  onOpenPublisher,
}) => {
  const [envFilter, setEnvFilter] = useState<'all' | 'main' | 'beta'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'failure' | 'running'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [payload, setPayload] = useState<DeploymentStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inline Super Admin unlock when bearer token is not yet active
  const [unlockPass, setUnlockPass] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Expandable job-level pipeline step logs
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [jobsByRunId, setJobsByRunId] = useState<Record<number, { loading: boolean; error?: string; jobs?: PipelineJob[] }>>({});

  const fetchDeployments = useCallback(
    async (branchOverride?: 'all' | 'main' | 'beta', bearerOverride?: string) => {
      const token = (bearerOverride ?? adminBearerToken).trim();
      if (!token) return;
      const targetBranch = branchOverride ?? envFilter;
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch(
          `/api/admin/deployments/status?branch=${encodeURIComponent(targetBranch)}&perPage=30`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
          }
        );
        const data = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403) {
          onTokenChange('');
          setErrorMsg('Super Admin session expired. Unlock below to query live deployment logs.');
          return;
        }
        if (!res.ok || !data?.ok) {
          setErrorMsg(data?.error || `Deployment status request failed (HTTP ${res.status})`);
          return;
        }
        setPayload(data as DeploymentStatusPayload);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Unable to query deployment pipeline status.');
      } finally {
        setLoading(false);
      }
    },
    [adminBearerToken, envFilter, onTokenChange]
  );

  useEffect(() => {
    if (adminBearerToken) {
      void fetchDeployments(envFilter, adminBearerToken);
    }
  }, [adminBearerToken, envFilter, fetchDeployments]);

  useEffect(() => {
    if (!autoRefresh || !adminBearerToken) return;
    const timer = window.setInterval(() => {
      void fetchDeployments(envFilter, adminBearerToken);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, adminBearerToken, envFilter, fetchDeployments]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockPass.trim()) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'safetylink', password: unlockPass }),
      });
      const data = await res.json().catch(() => ({}));
      const nextToken = data?.localToken || data?.token;
      if (res.ok && nextToken) {
        onTokenChange(nextToken);
        setUnlockPass('');
        void fetchDeployments(envFilter, nextToken);
      } else {
        setUnlockError(data?.error || `Authentication failed (HTTP ${res.status})`);
      }
    } catch (err: any) {
      setUnlockError(err?.message || 'Network error verifying admin credentials.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const toggleRunLogs = async (runId: number) => {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(runId);
    if (jobsByRunId[runId]?.jobs || jobsByRunId[runId]?.loading) return;

    setJobsByRunId((prev) => ({ ...prev, [runId]: { loading: true } }));
    try {
      const res = await fetch(`/api/admin/deployments/runs/${runId}/jobs`, {
        headers: { Authorization: `Bearer ${adminBearerToken}` },
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setJobsByRunId((prev) => ({
          ...prev,
          [runId]: { loading: false, error: data?.error || `Could not load job steps (HTTP ${res.status})` },
        }));
        return;
      }
      setJobsByRunId((prev) => ({
        ...prev,
        [runId]: { loading: false, jobs: Array.isArray(data.jobs) ? data.jobs : [] },
      }));
    } catch (err: any) {
      setJobsByRunId((prev) => ({
        ...prev,
        [runId]: { loading: false, error: err?.message || 'Network error fetching pipeline steps.' },
      }));
    }
  };

  const filteredRuns = useMemo(() => {
    const runs = payload?.runs || [];
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((run) => {
      const outcome = resolveRunOutcome(run.status, run.conclusion);
      if (statusFilter !== 'all' && outcome.key !== statusFilter) return false;
      if (!q) return true;
      return (
        run.workflowName.toLowerCase().includes(q) ||
        run.displayTitle.toLowerCase().includes(q) ||
        run.branch.toLowerCase().includes(q) ||
        run.commitSha.toLowerCase().includes(q) ||
        run.actor.toLowerCase().includes(q) ||
        String(run.runNumber).includes(q)
      );
    });
  }, [payload?.runs, statusFilter, searchQuery]);

  if (!adminBearerToken) {
    return (
      <section className="bg-slate-950/90 border border-slate-800 rounded-xl p-6 max-w-xl mx-auto text-left space-y-4">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">Deployment Status</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Authenticate your Super Admin session to query live GitHub Actions pipeline runs, environment versions (Main vs Beta), and build step logs.
            </p>
          </div>
        </div>
        <form onSubmit={handleUnlock} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={unlockPass}
              onChange={(e) => setUnlockPass(e.target.value)}
              placeholder="Super Admin password"
              className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
              required
            />
            <button
              type="submit"
              disabled={unlockBusy || !unlockPass.trim()}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {unlockBusy ? 'Verifying...' : 'Unlock Pipeline Logs'}
            </button>
          </div>
          {unlockError && <p className="text-xs text-red-400 font-mono">{unlockError}</p>}
        </form>
      </section>
    );
  }

  const mainEnv = payload?.environments.main;
  const betaEnv = payload?.environments.beta;
  const summary = payload?.summary;

  return (
    <section className="space-y-6 text-left animate-fadeIn">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-100 tracking-tight">Deployment Status</h2>
          <p className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{payload?.repo || 'Charesmagna/SafetyLink-Core'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {payload?.fetchedAt ? `Updated ${formatTimestamp(payload.fetchedAt)}` : 'Querying pipeline...'}
            </span>
            {payload?.tokenAuthenticated !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span>{payload.tokenAuthenticated ? 'Authenticated API' : 'Public API'}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {onOpenPublisher && (
            <button
              type="button"
              onClick={onOpenPublisher}
              className="px-3 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              Open Publisher
            </button>
          )}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            aria-pressed={autoRefresh}
            className={`px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              autoRefresh
                ? 'border-amber-500/60 bg-amber-950/40 text-amber-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {autoRefresh ? 'Auto-refresh: On (30s)' : 'Auto-refresh: Off'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchDeployments(envFilter)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Warning or Error Notice */}
      {(errorMsg || payload?.warning) && (
        <div className="p-3.5 rounded-lg bg-red-950/40 border border-red-500/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-200">
            <XCircle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
            <span>{errorMsg || payload?.warning}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchDeployments(envFilter)}
            className="px-3 py-1 rounded-md bg-red-900/60 hover:bg-red-800/70 text-xs font-medium text-red-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Environment Comparison Grid: Main vs Beta */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {([
          { key: 'main', env: mainEnv, fallbackTitle: 'Main (Official v1)' },
          { key: 'beta', env: betaEnv, fallbackTitle: 'Beta (Testing Track)' },
        ] as const).map(({ key, env, fallbackTitle }) => {
          const runOutcome = env?.lastRunStatus ? resolveRunOutcome(env.lastRunStatus, env.lastRunConclusion) : null;
          return (
            <div
              key={key}
              className="bg-slate-950/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-slate-400">{env?.label || fallbackTitle}</div>
                    <div className="text-2xl font-bold font-mono tabular-nums text-slate-100 mt-0.5">
                      {loading && !env ? '—' : env?.version || '—'}
                    </div>
                  </div>
                  <div className="text-right text-xs font-mono tabular-nums">
                    {runOutcome ? (
                      <div className={`inline-flex items-center gap-1.5 font-medium ${runOutcome.textClass}`}>
                        <OutcomeIcon outcome={runOutcome.key} />
                        <span>{runOutcome.label}</span>
                      </div>
                    ) : (
                      <span className="text-slate-500">No recent run</span>
                    )}
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      branch: {env?.branch || key}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 font-mono tabular-nums pt-1 border-t border-slate-800/80">
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    <GitBranch className="w-3 h-3 text-slate-500" aria-hidden="true" />
                    {env?.headSha || '—'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{env?.headDate ? formatRelativeTime(env.headDate) : '—'}</span>
                  {env?.sizeMb ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{env.sizeMb} MB APK</span>
                    </>
                  ) : null}
                  {key === 'beta' && env?.sameBuildAsMain && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-400">Matches Main build</span>
                    </>
                  )}
                  {key === 'beta' && env?.branchBehindMain && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-400">Git branch behind Main</span>
                    </>
                  )}
                </div>

                {env?.headMessage && (
                  <p className="text-xs text-slate-400 truncate" title={env.headMessage}>
                    {env.headMessage}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setEnvFilter(key)}
                  className="text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  Filter {key === 'main' ? 'Main' : 'Beta'} runs
                </button>
                {env?.apkUrl && (
                  <a
                    href={env.apkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download APK</span>
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 4-Column Pipeline Telemetry Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-800 rounded-xl bg-slate-950/90 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        <div className="p-4">
          <div className="text-xs text-slate-400">Build Success Rate</div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
            {summary?.successRatePct !== null && summary?.successRatePct !== undefined
              ? `${summary.successRatePct.toFixed(1)}%`
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            {summary ? `${summary.successCount} passed / ${summary.totalRuns} sampled` : 'Loading...'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Successful Runs</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-100 mt-1">
            {summary ? summary.successCount : '—'}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            {summary ? `${summary.inProgressCount} active in queue` : 'Loading...'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Failed Builds</div>
          <div
            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
              (summary?.failureCount || 0) > 0 ? 'text-red-400' : 'text-slate-100'
            }`}
          >
            {summary ? summary.failureCount : '—'}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            {summary ? `${summary.cancelledCount} cancelled or skipped` : 'Loading...'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Average Duration</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-100 mt-1">
            {formatDuration(summary?.avgDurationSeconds ?? null)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Completed pipeline runs
          </div>
        </div>
      </div>

      {/* Build History Table & Expandable Step Logs */}
      <div className="bg-slate-950/90 border border-slate-800 rounded-xl overflow-hidden">
        {/* Filter & Search Toolbar */}
        <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Environment Segmented Filter */}
            <div className="inline-flex items-center p-0.5 bg-slate-900 border border-slate-800 rounded-lg" role="group" aria-label="Environment filter">
              {([
                { id: 'all', label: 'All Envs' },
                { id: 'main', label: 'Main' },
                { id: 'beta', label: 'Beta' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEnvFilter(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    envFilter === opt.id
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Outcome Segmented Filter */}
            <div className="inline-flex items-center p-0.5 bg-slate-900 border border-slate-800 rounded-lg" role="group" aria-label="Build status filter">
              {([
                { id: 'all', label: 'All Statuses' },
                { id: 'success', label: 'Success' },
                { id: 'failure', label: 'Failed' },
                { id: 'running', label: 'In Progress' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    statusFilter === opt.id
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search workflow, SHA, commit..."
              className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {/* Table Content */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400 bg-slate-900/40">
                <th className="py-2.5 px-4 whitespace-nowrap">Status</th>
                <th className="py-2.5 px-4">Workflow &amp; Commit</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Environment</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Run</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Duration</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Started</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Logs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {loading && !payload ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="h-11 animate-pulse">
                    <td className="px-4 py-2.5"><div className="h-3.5 w-16 bg-slate-800 rounded" /></td>
                    <td className="px-4 py-2.5"><div className="h-3.5 w-64 bg-slate-800 rounded" /></td>
                    <td className="px-4 py-2.5"><div className="h-3.5 w-14 bg-slate-800 rounded" /></td>
                    <td className="px-4 py-2.5"><div className="h-3.5 w-12 bg-slate-800 rounded ml-auto" /></td>
                    <td className="px-4 py-2.5"><div className="h-3.5 w-14 bg-slate-800 rounded ml-auto" /></td>
                    <td className="px-4 py-2.5"><div className="h-3.5 w-24 bg-slate-800 rounded ml-auto" /></td>
                    <td className="px-4 py-2.5"><div className="h-3.5 w-12 bg-slate-800 rounded ml-auto" /></td>
                  </tr>
                ))
              ) : filteredRuns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center space-y-2">
                    <p className="text-xs text-slate-400">
                      No pipeline runs match the current filters.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setEnvFilter('all');
                        setStatusFilter('all');
                        setSearchQuery('');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  </td>
                </tr>
              ) : (
                filteredRuns.map((run) => {
                  const outcome = resolveRunOutcome(run.status, run.conclusion);
                  const isExpanded = expandedRunId === run.id;
                  const jobState = jobsByRunId[run.id];
                  return (
                    <React.Fragment key={run.id}>
                      <tr
                        className={`hover:bg-slate-900/60 transition-colors ${
                          isExpanded ? 'bg-slate-900/70' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 font-medium ${outcome.textClass}`}>
                            <OutcomeIcon outcome={outcome.key} />
                            <span>{outcome.label}</span>
                          </span>
                        </td>

                        <td className="py-2.5 px-4 max-w-md">
                          <div className="font-medium text-slate-100 truncate">{run.workflowName}</div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5 flex items-center gap-1.5">
                            <span className="font-mono text-slate-300 shrink-0">{run.commitSha || '—'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{run.displayTitle || run.event}</span>
                          </div>
                        </td>

                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span
                            className={`font-mono text-xs font-medium ${
                              run.environment === 'Beta'
                                ? 'text-amber-300'
                                : run.environment === 'Main'
                                ? 'text-emerald-300'
                                : 'text-slate-300'
                            }`}
                          >
                            {run.environment}
                          </span>
                          <span className="text-[11px] text-slate-500 font-mono ml-1.5">({run.branch})</span>
                        </td>

                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          #{run.runNumber}
                        </td>

                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          {formatDuration(run.durationSeconds)}
                        </td>

                        <td
                          className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap"
                          title={formatTimestamp(run.createdAt)}
                        >
                          {formatRelativeTime(run.createdAt)}
                        </td>

                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void toggleRunLogs(run.id)}
                            aria-expanded={isExpanded}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-amber-300 transition-colors cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>Steps</span>
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-950">
                          <td colSpan={7} className="px-5 py-4 border-t border-slate-800/80">
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-2 text-slate-300 font-medium">
                                  <Terminal className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                                  <span>Pipeline Job &amp; Step Execution Log</span>
                                  <span aria-hidden="true" className="text-slate-600">·</span>
                                  <span className="font-mono text-slate-400">
                                    Triggered by {run.actor} via {run.event}
                                  </span>
                                </div>
                                <a
                                  href={run.htmlUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                                >
                                  <span>Full Console Output on GitHub</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              </div>

                              {jobState?.loading ? (
                                <div className="flex items-center gap-2 text-xs font-mono text-slate-400 py-2">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" aria-hidden="true" />
                                  <span>Fetching job steps for run #{run.runNumber}...</span>
                                </div>
                              ) : jobState?.error ? (
                                <p className="text-xs font-mono text-red-400">{jobState.error}</p>
                              ) : !jobState?.jobs || jobState.jobs.length === 0 ? (
                                <p className="text-xs font-mono text-slate-500">No job details reported yet for this run.</p>
                              ) : (
                                <div className="space-y-4">
                                  {jobState.jobs.map((job) => {
                                    const jobOutcome = resolveRunOutcome(job.status, job.conclusion);
                                    return (
                                      <div key={job.id} className="border-t border-slate-800/70 pt-3 first:border-t-0 first:pt-0 space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                          <div className="flex items-center gap-2">
                                            <OutcomeIcon outcome={jobOutcome.key} />
                                            <span className="font-semibold text-slate-200">{job.name}</span>
                                            <span aria-hidden="true" className="text-slate-600">·</span>
                                            <span className="font-mono text-slate-400">{job.runnerName}</span>
                                          </div>
                                          <div className="flex items-center gap-2 font-mono tabular-nums text-slate-400">
                                            <Clock className="w-3 h-3" aria-hidden="true" />
                                            <span>{formatDuration(job.durationSeconds)}</span>
                                          </div>
                                        </div>

                                        <div className="divide-y divide-slate-900 bg-slate-900/40 rounded-lg border border-slate-800/70">
                                          {job.steps.map((step) => {
                                            const stepOutcome = resolveRunOutcome(step.status, step.conclusion);
                                            return (
                                              <div
                                                key={`${job.id}-${step.number}`}
                                                className="flex items-center justify-between gap-3 px-3 py-1.5 text-[11px] font-mono"
                                              >
                                                <div className="flex items-center gap-2 min-w-0">
                                                  <span className="text-slate-600 tabular-nums w-5 text-right shrink-0">
                                                    {step.number}.
                                                  </span>
                                                  <OutcomeIcon outcome={stepOutcome.key} />
                                                  <span className="text-slate-200 truncate">{step.name}</span>
                                                </div>
                                                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                                                  <span className={stepOutcome.textClass}>{stepOutcome.label}</span>
                                                  <span className="text-slate-500 w-12 text-right">
                                                    {formatDuration(step.durationSeconds)}
                                                  </span>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
