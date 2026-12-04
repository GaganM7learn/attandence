import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Filter,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { BRANCHES, SECTIONS } from '../../shared/validation';
import { CyberBackground } from '../components/CyberBackground';
import { NxGenBrand } from '../components/NxGenBrand';
import { QrCameraScanner } from '../components/QrCameraScanner';
import { apiRequest, downloadAuthenticatedBlob, type ApiError } from '../lib/apiClient';
import { getBrowserSupabaseClient, isSupabaseBrowserConfigured } from '../lib/supabaseClient';

interface DashboardRegistration {
  id: string;
  name: string;
  rollNumber: string;
  email: string;
  section: string;
  branch: string;
  status: 'PENDING' | 'ACCEPTED';
  createdAt: string;
  acceptedAt: string | null;
  acceptedByEmail: string | null;
}

interface RecentAcceptanceItem {
  id: string;
  registrationId: string;
  hostEmail: string;
  acceptedAt: string;
  studentName: string;
  rollNumber: string;
  branch: string;
  section: string;
}

interface DashboardResponse {
  currentHost: {
    id: string;
    email: string;
    fullName: string;
    role: 'host' | 'admin';
  };
  stats: {
    totalRegistrations: number;
    pendingRegistrations: number;
    acceptedRegistrations: number;
    activeHosts: number;
  };
  registrations: DashboardRegistration[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  recentAcceptances: RecentAcceptanceItem[];
}

interface AdminHostRow {
  id: string;
  email: string;
  fullName: string;
  role: 'host' | 'admin';
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  acceptedCount: number;
}

interface AdminHostsResponse {
  hosts: AdminHostRow[];
  acceptanceHistory: {
    items: Array<{
      id: string;
      registrationId: string;
      hostEmail: string;
      action: string;
      acceptedAt: string;
      studentName: string;
      rollNumber: string;
      branch: string;
      section: string;
    }>;
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
    };
  };
}

interface ModalVerifyState {
  token: string;
  loading: boolean;
  accepting: boolean;
  registration: (DashboardRegistration & { acceptedBy?: string | null }) | null;
  banner: { tone: 'success' | 'already' | 'error'; text: string } | null;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HostDashboardPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const isAdminPath = location.pathname === '/admin';

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState<'console' | 'admin'>(isAdminPath ? 'admin' : 'console');

  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  // Filters & Server-side Pagination
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  // Admin state
  const [adminData, setAdminData] = useState<AdminHostsResponse | null>(null);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [logsPage, setLogsPage] = useState(1);
  const [togglingHostId, setTogglingHostId] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Inline QR Verification Modal
  const [scanModal, setScanModal] = useState<ModalVerifyState | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Verify session on mount
  useEffect(() => {
    let mounted = true;
    const initAuth = async () => {
      if (!isSupabaseBrowserConfigured) {
        navigate('/host/login', { replace: true });
        return;
      }
      try {
        const supabase = getBrowserSupabaseClient();
        const { data } = await supabase.auth.getSession();
        const jwt = data.session?.access_token;
        if (!jwt) {
          navigate('/host/login', { replace: true });
          return;
        }

        const sessionRes = await apiRequest<{
          host: { role: 'host' | 'admin'; mustChangePassword: boolean };
        }>('/api/host/session', { accessToken: jwt });

        if (!mounted) return;
        if (sessionRes.host.mustChangePassword) {
          navigate('/host/login', { replace: true });
          return;
        }

        if (isAdminPath && sessionRes.host.role !== 'admin') {
          setActiveTab('console');
        }

        setAccessToken(jwt);
        setAuthReady(true);
      } catch {
        if (mounted) navigate('/host/login', { replace: true });
      }
    };
    void initAuth();
    return () => {
      mounted = false;
    };
  }, [isAdminPath, navigate]);

  const queryParamsString = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('pageSize', '20');
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (branchFilter) params.set('branch', branchFilter);
    if (sectionFilter) params.set('section', sectionFilter);
    if (statusFilter) params.set('status', statusFilter);
    return params.toString();
  }, [branchFilter, debouncedSearch, page, sectionFilter, statusFilter]);

  const fetchDashboard = useCallback(async () => {
    if (!accessToken) return;
    setLoadingDashboard(true);
    setDashboardError(null);
    try {
      const data = await apiRequest<DashboardResponse>(
        `/api/host/dashboard?${queryParamsString}`,
        { accessToken }
      );
      setDashboard(data);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.status === 401 || apiErr?.status === 403) {
        navigate('/host/login', { replace: true });
        return;
      }
      setDashboardError(apiErr?.message || 'Failed to load dashboard data.');
    } finally {
      setLoadingDashboard(false);
    }
  }, [accessToken, navigate, queryParamsString]);

  const fetchAdminData = useCallback(async () => {
    if (!accessToken || dashboard?.currentHost.role !== 'admin') return;
    setLoadingAdmin(true);
    setAdminError(null);
    try {
      const data = await apiRequest<AdminHostsResponse>(
        `/api/admin/hosts?logsPage=${logsPage}&logsPageSize=15`,
        { accessToken }
      );
      setAdminData(data);
    } catch (err) {
      const apiErr = err as ApiError;
      setAdminError(apiErr?.message || 'Failed to load administration data.');
    } finally {
      setLoadingAdmin(false);
    }
  }, [accessToken, dashboard?.currentHost.role, logsPage]);

  useEffect(() => {
    if (authReady) {
      void fetchDashboard();
    }
  }, [authReady, fetchDashboard]);

  useEffect(() => {
    if (authReady && activeTab === 'admin' && dashboard?.currentHost.role === 'admin') {
      void fetchAdminData();
    }
  }, [activeTab, authReady, dashboard?.currentHost.role, fetchAdminData]);

  // Refresh efficiently when host returns to tab (no wasteful background polling loop)
  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden && authReady) {
        void fetchDashboard();
        if (activeTab === 'admin' && dashboard?.currentHost.role === 'admin') {
          void fetchAdminData();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [activeTab, authReady, dashboard?.currentHost.role, fetchAdminData, fetchDashboard]);

  const handleOpenTokenVerification = useCallback(
    async (token: string) => {
      if (!accessToken) return;
      setScanModal({
        token,
        loading: true,
        accepting: false,
        registration: null,
        banner: null,
      });

      try {
        const res = await apiRequest<{
          registration: DashboardRegistration & { acceptedBy?: string | null };
        }>(`/api/verify/${encodeURIComponent(token)}`, { accessToken });

        setScanModal({
          token,
          loading: false,
          accepting: false,
          registration: res.registration,
          banner:
            res.registration.status === 'ACCEPTED'
              ? {
                  tone: 'already',
                  text: 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
                }
              : null,
        });
      } catch (err) {
        const apiErr = err as ApiError;
        setScanModal({
          token,
          loading: false,
          accepting: false,
          registration: null,
          banner: {
            tone: 'error',
            text: apiErr?.message || 'Invalid QR verification token.',
          },
        });
      }
    },
    [accessToken]
  );

  const handleAcceptInModal = async () => {
    if (!accessToken || !scanModal || scanModal.accepting) return;
    setScanModal((prev) => (prev ? { ...prev, accepting: true, banner: null } : null));

    try {
      const res = await apiRequest<{
        outcome: 'ACCEPTED' | 'ALREADY_ACCEPTED';
        message: string;
        registration: DashboardRegistration;
      }>(`/api/verify/${encodeURIComponent(scanModal.token)}`, {
        method: 'POST',
        accessToken,
      });

      setScanModal((prev) =>
        prev
          ? {
              ...prev,
              accepting: false,
              registration: res.registration,
              banner: {
                tone: res.outcome === 'ACCEPTED' ? 'success' : 'already',
                text: res.message,
              },
            }
          : null
      );

      // Immediately refresh counts & activity feed after acceptance
      void fetchDashboard();
      if (dashboard?.currentHost.role === 'admin') {
        void fetchAdminData();
      }
    } catch (err) {
      const apiErr = err as ApiError;
      const payload = apiErr?.payload as
        | { message?: string; registration?: DashboardRegistration }
        | undefined;

      if (apiErr?.status === 409 && payload?.registration) {
        setScanModal((prev) =>
          prev
            ? {
                ...prev,
                accepting: false,
                registration: payload.registration ?? null,
                banner: {
                  tone: 'already',
                  text: payload.message || 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
                },
              }
            : null
        );
        void fetchDashboard();
      } else {
        setScanModal((prev) =>
          prev
            ? {
                ...prev,
                accepting: false,
                banner: {
                  tone: 'error',
                  text: apiErr?.message || 'Failed to accept registration.',
                },
              }
            : null
        );
      }
    }
  };

  const handleToggleHostActive = async (hostRow: AdminHostRow) => {
    if (!accessToken || togglingHostId) return;
    setTogglingHostId(hostRow.id);
    setAdminError(null);

    try {
      await apiRequest('/api/admin/hosts', {
        method: 'PATCH',
        accessToken,
        body: {
          hostId: hostRow.id,
          isActive: !hostRow.isActive,
        },
      });
      await Promise.all([fetchAdminData(), fetchDashboard()]);
    } catch (err) {
      const apiErr = err as ApiError;
      setAdminError(apiErr?.message || 'Failed to update host account.');
    } finally {
      setTogglingHostId(null);
    }
  };

  const handleDownloadExcel = async () => {
    if (!accessToken || exportingExcel) return;
    setExportingExcel(true);
    setAdminError(null);
    try {
      const blob = await downloadAuthenticatedBlob('/api/admin/export-excel', accessToken);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '1.xlsx';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      const apiErr = err as ApiError;
      setAdminError(apiErr?.message || 'Could not download Excel workbook.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleLogout = async () => {
    if (isSupabaseBrowserConfigured) {
      await getBrowserSupabaseClient().auth.signOut();
    }
    navigate('/host/login', { replace: true });
  };

  const isAdmin = dashboard?.currentHost.role === 'admin';

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden pb-12">
      <CyberBackground />

      <div className="relative z-10 mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
        {/* Top Bar */}
        <header className="nx-surface-card mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl px-4 py-3.5 sm:px-6">
          <NxGenBrand subtitle="Host Operations & Verification Console" compact />

          <div className="flex flex-wrap items-center gap-2.5">
            {dashboard?.currentHost && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-[#111820] px-3 py-1.5 text-xs">
                <span className="font-mono text-[#f0fdf4]">{dashboard.currentHost.email}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    isAdmin
                      ? 'bg-[#a3e635]/20 text-[#a3e635]'
                      : 'bg-emerald-500/20 text-[#10b981]'
                  }`}
                >
                  {dashboard.currentHost.role}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                void fetchDashboard();
                if (activeTab === 'admin' && isAdmin) void fetchAdminData();
              }}
              disabled={loadingDashboard}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-[#111820] px-3 py-2 text-xs font-semibold text-[#f0fdf4] transition hover:border-emerald-400/60"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#10b981] ${loadingDashboard ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </header>

        {/* Role Tabs (Admin Console shown strictly to admins) */}
        {isAdmin && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-emerald-500/25 bg-[#111820] p-1">
              <button
                type="button"
                onClick={() => setActiveTab('console')}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                  activeTab === 'console'
                    ? 'bg-emerald-500/20 text-[#f0fdf4]'
                    : 'text-[#94a3b8] hover:text-[#f0fdf4]'
                }`}
              >
                <QrCode className="h-4 w-4 text-[#10b981]" />
                Host Verification Console
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                  activeTab === 'admin'
                    ? 'bg-emerald-500/20 text-[#f0fdf4]'
                    : 'text-[#94a3b8] hover:text-[#f0fdf4]'
                }`}
              >
                <Shield className="h-4 w-4 text-[#a3e635]" />
                Admin Management &amp; Export
              </button>
            </div>

            <button
              type="button"
              disabled={exportingExcel}
              onClick={() => void handleDownloadExcel()}
              className="nx-glow-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold sm:text-sm"
            >
              {exportingExcel ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Download 1.xlsx
            </button>
          </div>
        )}

        {dashboardError && (
          <div
            role="alert"
            className="mb-6 flex items-center gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{dashboardError}</span>
          </div>
        )}

        {/* 4 Summary Metric Cards */}
        <section className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <div className="nx-surface-card rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-[#94a3b8]">
              <span>Total Registrations</span>
              <Users className="h-4 w-4 text-[#10b981]" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#f0fdf4] sm:text-3xl">
              {dashboard?.stats.totalRegistrations ?? '—'}
            </p>
          </div>

          <div className="nx-surface-card rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-[#94a3b8]">
              <span>Pending</span>
              <Clock className="h-4 w-4 text-[#a3e635]" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#a3e635] sm:text-3xl">
              {dashboard?.stats.pendingRegistrations ?? '—'}
            </p>
          </div>

          <div className="nx-surface-card rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-[#94a3b8]">
              <span>Accepted</span>
              <CheckCircle2 className="h-4 w-4 text-[#10b981]" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#10b981] sm:text-3xl">
              {dashboard?.stats.acceptedRegistrations ?? '—'}
            </p>
          </div>

          <div className="nx-surface-card rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs text-[#94a3b8]">
              <span>Active Hosts</span>
              <ShieldCheck className="h-4 w-4 text-[#10b981]" />
            </div>
            <p className="mt-2 text-2xl font-bold text-[#f0fdf4] sm:text-3xl">
              {dashboard?.stats.activeHosts ?? '—'}
            </p>
          </div>
        </section>

        {activeTab === 'console' ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left Column: Scanner + Recent Activity */}
            <div className="space-y-6 lg:col-span-5">
              <section className="nx-surface-card rounded-2xl p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-[#f0fdf4]">QR Verification Scanner</h2>
                    <p className="text-xs text-[#94a3b8]">
                      Scan student QR pass or paste verification token
                    </p>
                  </div>
                  <QrCode className="h-5 w-5 text-[#10b981]" />
                </div>
                <QrCameraScanner
                  onTokenDetected={(token) => void handleOpenTokenVerification(token)}
                />
              </section>

              <section className="nx-surface-card rounded-2xl p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#f0fdf4]">Recent Acceptance Activity</h2>
                  <Activity className="h-4 w-4 text-[#a3e635]" />
                </div>

                {!dashboard?.recentAcceptances.length ? (
                  <p className="py-6 text-center text-xs text-[#94a3b8]">
                    No student acceptances recorded yet.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {dashboard.recentAcceptances.map((item) => (
                      <li
                        key={item.id}
                        className="rounded-xl border border-emerald-500/15 bg-[#111820] px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#f0fdf4]">{item.studentName}</span>
                          <span className="font-mono text-[#10b981]">{item.rollNumber}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                          <span>
                            Accepted by <strong className="text-[#a3e635]">{item.hostEmail}</strong>
                          </span>
                          <span>{formatShortDate(item.acceptedAt)}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Right Column: Search, Filters & Paginated Registrations */}
            <section className="nx-surface-card rounded-2xl p-5 lg:col-span-7">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#f0fdf4]">Student Registrations</h2>
                  <p className="text-xs text-[#94a3b8]">
                    Paginated server-side query ({dashboard?.pagination.totalItems ?? 0} matching)
                  </p>
                </div>
                <Filter className="h-4 w-4 text-[#10b981]" />
              </div>

              {/* Search & Filter Bar */}
              <div className="mb-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="relative sm:col-span-2 lg:col-span-4">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-emerald-400/70" />
                  <input
                    type="search"
                    aria-label="Search by name or roll number"
                    placeholder="Search by full name or roll number..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] py-2.5 pr-4 pl-9 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/55 focus:border-[#10b981] focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Filter by branch"
                  value={branchFilter}
                  onChange={(e) => {
                    setBranchFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-emerald-500/25 bg-[#111820] px-3 py-2 text-xs text-[#f0fdf4] focus:border-[#10b981] focus:outline-none"
                >
                  <option value="">All Branches</option>
                  {BRANCHES.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by section"
                  value={sectionFilter}
                  onChange={(e) => {
                    setSectionFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-emerald-500/25 bg-[#111820] px-3 py-2 text-xs text-[#f0fdf4] focus:border-[#10b981] focus:outline-none"
                >
                  <option value="">All Sections</option>
                  {SECTIONS.map((s) => (
                    <option key={s} value={s}>
                      Section {s}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-emerald-500/25 bg-[#111820] px-3 py-2 text-xs text-[#f0fdf4] focus:border-[#10b981] focus:outline-none"
                >
                  <option value="">All Statuses</option>
                  <option value="PENDING">PENDING</option>
                  <option value="ACCEPTED">ACCEPTED</option>
                </select>

                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                    setBranchFilter('');
                    setSectionFilter('');
                    setStatusFilter('');
                    setPage(1);
                  }}
                  className="rounded-xl border border-emerald-500/25 bg-[#111820] px-3 py-2 text-xs font-medium text-[#94a3b8] transition hover:text-[#f0fdf4]"
                >
                  Clear Filters
                </button>
              </div>

              {/* Mobile-first Cards (< md) + Desktop Table (>= md) */}
              {loadingDashboard && !dashboard ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-[#10b981]" />
                </div>
              ) : !dashboard?.registrations.length ? (
                <div className="rounded-xl border border-emerald-500/15 bg-[#111820] py-10 text-center text-sm text-[#94a3b8]">
                  No registrations match your current filters.
                </div>
              ) : (
                <>
                  {/* Mobile cards */}
                  <div className="space-y-3 md:hidden">
                    {dashboard.registrations.map((reg) => (
                      <article
                        key={reg.id}
                        className="rounded-xl border border-emerald-500/20 bg-[#111820] p-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-semibold text-[#f0fdf4]">{reg.name}</h3>
                            <p className="font-mono text-xs text-[#10b981]">{reg.rollNumber}</p>
                          </div>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                              reg.status === 'ACCEPTED'
                                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                                : 'border-lime-400/40 bg-lime-400/10 text-[#a3e635]'
                            }`}
                          >
                            {reg.status}
                          </span>
                        </div>
                        <p className="mt-2 truncate text-xs text-[#94a3b8]">{reg.email}</p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                          <span>
                            {reg.branch} &bull; Sec {reg.section}
                          </span>
                          <span>{formatShortDate(reg.createdAt)}</span>
                        </div>
                        {reg.acceptedByEmail && (
                          <p className="mt-1.5 text-[11px] text-emerald-300">
                            Accepted by {reg.acceptedByEmail} ({formatShortDate(reg.acceptedAt)})
                          </p>
                        )}
                      </article>
                    ))}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden overflow-x-auto rounded-xl border border-emerald-500/20 md:block">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#111820] text-[#94a3b8]">
                        <tr>
                          <th className="px-3.5 py-3 font-semibold">Student</th>
                          <th className="px-3.5 py-3 font-semibold">Roll No</th>
                          <th className="px-3.5 py-3 font-semibold">Branch / Sec</th>
                          <th className="px-3.5 py-3 font-semibold">Status</th>
                          <th className="px-3.5 py-3 font-semibold">Registered</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-emerald-500/10 bg-[#0d1117]/60">
                        {dashboard.registrations.map((reg) => (
                          <tr key={reg.id} className="transition hover:bg-emerald-500/5">
                            <td className="px-3.5 py-3">
                              <div className="font-medium text-[#f0fdf4]">{reg.name}</div>
                              <div className="text-[11px] text-[#94a3b8]">{reg.email}</div>
                            </td>
                            <td className="px-3.5 py-3 font-mono font-semibold text-[#10b981]">
                              {reg.rollNumber}
                            </td>
                            <td className="px-3.5 py-3 text-[#f0fdf4]">
                              {reg.branch} &bull; {reg.section}
                            </td>
                            <td className="px-3.5 py-3">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                                  reg.status === 'ACCEPTED'
                                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                                    : 'border-lime-400/40 bg-lime-400/10 text-[#a3e635]'
                                }`}
                              >
                                {reg.status}
                              </span>
                              {reg.acceptedByEmail && (
                                <div className="mt-1 text-[10px] text-[#94a3b8]">
                                  by {reg.acceptedByEmail}
                                </div>
                              )}
                            </td>
                            <td className="px-3.5 py-3 text-[#94a3b8]">
                              {formatShortDate(reg.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* Server Pagination Controls */}
              {dashboard && dashboard.pagination.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between border-t border-emerald-500/15 pt-3 text-xs text-[#94a3b8]">
                  <span>
                    Page {dashboard.pagination.page} of {dashboard.pagination.totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-[#111820] px-3 py-1.5 text-[#f0fdf4] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={page >= dashboard.pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-[#111820] px-3 py-1.5 text-[#f0fdf4] disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Admin Panel (Host Accounts + Acceptance History + Excel Export) */
          <div className="space-y-6">
            {adminError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{adminError}</span>
              </div>
            )}

            <section className="nx-surface-card rounded-2xl p-5 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[#f0fdf4]">
                    Host Accounts Management (host01–host30)
                  </h2>
                  <p className="text-xs text-[#94a3b8]">
                    Disable or re-enable individual host accounts. Disabled hosts are blocked from
                    scanning or accepting registrations immediately.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchAdminData()}
                  disabled={loadingAdmin}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-[#111820] px-3 py-2 text-xs font-semibold text-[#f0fdf4]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-[#10b981] ${loadingAdmin ? 'animate-spin' : ''}`} />
                  Reload Hosts
                </button>
              </div>

              {loadingAdmin && !adminData ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-6 w-6 animate-spin text-[#10b981]" />
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-emerald-500/20">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#111820] text-[#94a3b8]">
                      <tr>
                        <th className="px-3.5 py-3 font-semibold">Email</th>
                        <th className="px-3.5 py-3 font-semibold">Role</th>
                        <th className="px-3.5 py-3 font-semibold">Status</th>
                        <th className="px-3.5 py-3 font-semibold">Password Setup</th>
                        <th className="px-3.5 py-3 font-semibold">Accepted</th>
                        <th className="px-3.5 py-3 font-semibold">Last Login</th>
                        <th className="px-3.5 py-3 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-500/10 bg-[#0d1117]/60">
                      {(adminData?.hosts ?? []).map((hp) => (
                        <tr key={hp.id} className="hover:bg-emerald-500/5">
                          <td className="px-3.5 py-3 font-mono font-medium text-[#f0fdf4]">
                            {hp.email}
                          </td>
                          <td className="px-3.5 py-3 uppercase text-[#94a3b8]">{hp.role}</td>
                          <td className="px-3.5 py-3">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                                hp.isActive
                                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                                  : 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                              }`}
                            >
                              {hp.isActive ? 'ACTIVE' : 'DISABLED'}
                            </span>
                          </td>
                          <td className="px-3.5 py-3">
                            {hp.mustChangePassword ? (
                              <span className="text-amber-300">Temp Password Pending</span>
                            ) : (
                              <span className="text-emerald-300">Configured</span>
                            )}
                          </td>
                          <td className="px-3.5 py-3 font-semibold text-[#f0fdf4]">
                            {hp.acceptedCount}
                          </td>
                          <td className="px-3.5 py-3 text-[#94a3b8]">
                            {formatShortDate(hp.lastLoginAt)}
                          </td>
                          <td className="px-3.5 py-3 text-right">
                            {hp.role === 'host' ? (
                              <button
                                type="button"
                                disabled={togglingHostId === hp.id}
                                onClick={() => void handleToggleHostActive(hp)}
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition ${
                                  hp.isActive
                                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                }`}
                              >
                                {togglingHostId === hp.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : hp.isActive ? (
                                  <UserX className="h-3 w-3" />
                                ) : (
                                  <UserCheck className="h-3 w-3" />
                                )}
                                {hp.isActive ? 'Disable' : 'Enable'}
                              </button>
                            ) : (
                              <span className="text-[11px] text-[#94a3b8]">Protected</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Full Acceptance History */}
            <section className="nx-surface-card rounded-2xl p-5 sm:p-6">
              <h2 className="mb-4 text-lg font-bold text-[#f0fdf4]">Acceptance Audit History</h2>
              {!adminData?.acceptanceHistory.items.length ? (
                <p className="py-6 text-center text-xs text-[#94a3b8]">
                  No acceptance events recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-emerald-500/20">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#111820] text-[#94a3b8]">
                      <tr>
                        <th className="px-3.5 py-3 font-semibold">Student</th>
                        <th className="px-3.5 py-3 font-semibold">Roll No</th>
                        <th className="px-3.5 py-3 font-semibold">Branch / Sec</th>
                        <th className="px-3.5 py-3 font-semibold">Accepted By Host</th>
                        <th className="px-3.5 py-3 font-semibold">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-500/10 bg-[#0d1117]/60">
                      {adminData.acceptanceHistory.items.map((item) => (
                        <tr key={item.id}>
                          <td className="px-3.5 py-3 font-medium text-[#f0fdf4]">
                            {item.studentName}
                          </td>
                          <td className="px-3.5 py-3 font-mono text-[#10b981]">{item.rollNumber}</td>
                          <td className="px-3.5 py-3 text-[#f0fdf4]">
                            {item.branch} &bull; {item.section}
                          </td>
                          <td className="px-3.5 py-3 font-mono text-[#a3e635]">{item.hostEmail}</td>
                          <td className="px-3.5 py-3 text-[#94a3b8]">
                            {formatShortDate(item.acceptedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {adminData && adminData.acceptanceHistory.pagination.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between text-xs text-[#94a3b8]">
                  <span>
                    Page {adminData.acceptanceHistory.pagination.page} of{' '}
                    {adminData.acceptanceHistory.pagination.totalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={logsPage <= 1}
                      onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-emerald-500/25 bg-[#111820] px-3 py-1.5 text-[#f0fdf4] disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={logsPage >= adminData.acceptanceHistory.pagination.totalPages}
                      onClick={() => setLogsPage((p) => p + 1)}
                      className="rounded-lg border border-emerald-500/25 bg-[#111820] px-3 py-1.5 text-[#f0fdf4] disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Inline QR Verification Modal */}
      {scanModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Verify scanned student pass"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-sm"
        >
          <div className="nx-surface-card w-full max-w-md rounded-2xl p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#f0fdf4]">QR Pass Verification</h3>
              <button
                type="button"
                aria-label="Close verification dialog"
                onClick={() => setScanModal(null)}
                className="rounded-lg p-1.5 text-[#94a3b8] hover:bg-emerald-500/10 hover:text-[#f0fdf4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {scanModal.loading ? (
              <div className="flex flex-col items-center py-10">
                <Loader2 className="h-7 w-7 animate-spin text-[#10b981]" />
                <p className="mt-2 text-xs text-[#94a3b8]">Checking central database...</p>
              </div>
            ) : (
              <div className="space-y-4">
                {scanModal.banner && (
                  <div
                    className={`rounded-xl border px-3.5 py-3 text-xs font-semibold ${
                      scanModal.banner.tone === 'success'
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                        : scanModal.banner.tone === 'already'
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
                          : 'border-rose-500/50 bg-rose-500/15 text-rose-100'
                    }`}
                  >
                    {scanModal.banner.text}
                  </div>
                )}

                {scanModal.registration && (
                  <div className="space-y-3 rounded-xl border border-emerald-500/20 bg-[#111820] p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-[#f0fdf4]">
                        {scanModal.registration.name}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                          scanModal.registration.status === 'ACCEPTED'
                            ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                            : 'border-lime-400/45 bg-lime-400/10 text-[#a3e635]'
                        }`}
                      >
                        {scanModal.registration.status}
                      </span>
                    </div>
                    <p className="font-mono text-[#10b981]">{scanModal.registration.rollNumber}</p>
                    <p className="text-[#94a3b8]">{scanModal.registration.email}</p>
                    <p className="text-[#f0fdf4]">
                      {scanModal.registration.branch} &bull; Section {scanModal.registration.section}
                    </p>
                    {scanModal.registration.acceptedByEmail && (
                      <p className="text-emerald-300">
                        Accepted by {scanModal.registration.acceptedByEmail} at{' '}
                        {formatShortDate(scanModal.registration.acceptedAt)}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row">
                  {scanModal.registration?.status === 'PENDING' && (
                    <button
                      type="button"
                      disabled={scanModal.accepting}
                      onClick={() => void handleAcceptInModal()}
                      className="nx-glow-btn flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs font-bold"
                    >
                      {scanModal.accepting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      ACCEPT REGISTRATION
                    </button>
                  )}

                  <Link
                    to={`/verify/${encodeURIComponent(scanModal.token)}`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-[#111820] px-4 py-3 text-xs font-semibold text-[#f0fdf4] hover:border-emerald-400/60"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[#10b981]" />
                    Full Page
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
