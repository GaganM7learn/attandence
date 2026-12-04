import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Hash,
  LayoutDashboard,
  Loader2,
  Mail,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { CyberBackground } from '../components/CyberBackground';
import { NxGenBrand } from '../components/NxGenBrand';
import { apiRequest, type ApiError } from '../lib/apiClient';
import { getBrowserSupabaseClient, isSupabaseBrowserConfigured } from '../lib/supabaseClient';

interface VerifiedRegistration {
  id: string;
  name: string;
  rollNumber: string;
  email: string;
  section: string;
  branch: string;
  status: 'PENDING' | 'ACCEPTED';
  createdAt: string;
  acceptedAt: string | null;
  acceptedBy: string | null;
  acceptedByEmail: string | null;
}

interface VerifyGetResponse {
  registration: VerifiedRegistration;
  message: string;
}

interface AcceptPostResponse {
  outcome: 'ACCEPTED' | 'ALREADY_ACCEPTED';
  message: string;
  registration: VerifiedRegistration;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

export function VerifyPage() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [hostEmail, setHostEmail] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [registration, setRegistration] = useState<VerifiedRegistration | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'success' | 'already' | 'error';
    text: string;
  } | null>(null);

  const loadVerification = useCallback(async () => {
    setLoading(true);
    setBanner(null);

    if (!isSupabaseBrowserConfigured) {
      setBanner({
        tone: 'error',
        text: 'Supabase configuration is missing in this environment.',
      });
      setLoading(false);
      return;
    }

    try {
      const supabase = getBrowserSupabaseClient();
      const { data } = await supabase.auth.getSession();
      const jwt = data.session?.access_token;

      if (!jwt) {
        navigate(`/host/login?redirect=${encodeURIComponent(`/verify/${token}`)}`, {
          replace: true,
        });
        return;
      }

      const sessionRes = await apiRequest<{
        host: { email: string; mustChangePassword: boolean };
      }>('/api/host/session', { accessToken: jwt });

      if (sessionRes.host.mustChangePassword) {
        navigate(`/host/login?redirect=${encodeURIComponent(`/verify/${token}`)}`, {
          replace: true,
        });
        return;
      }

      setAccessToken(jwt);
      setHostEmail(sessionRes.host.email);

      const verifyRes = await apiRequest<VerifyGetResponse>(
        `/api/verify/${encodeURIComponent(token)}`,
        { accessToken: jwt }
      );
      setRegistration(verifyRes.registration);
      if (verifyRes.registration.status === 'ACCEPTED') {
        setBanner({
          tone: 'already',
          text: 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
        });
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.status === 401 || apiErr?.code === 'PASSWORD_CHANGE_REQUIRED') {
        navigate(`/host/login?redirect=${encodeURIComponent(`/verify/${token}`)}`, {
          replace: true,
        });
        return;
      }
      setBanner({
        tone: 'error',
        text: apiErr?.message || 'Unable to verify this QR code.',
      });
    } finally {
      setLoading(false);
    }
  }, [navigate, token]);

  useEffect(() => {
    void loadVerification();
  }, [loadVerification]);

  const handleAccept = async () => {
    if (!accessToken || !registration || accepting) return;
    setAccepting(true);
    setBanner(null);

    try {
      const res = await apiRequest<AcceptPostResponse>(
        `/api/verify/${encodeURIComponent(token)}`,
        {
          method: 'POST',
          accessToken,
        }
      );
      setRegistration(res.registration);
      setBanner({
        tone: res.outcome === 'ACCEPTED' ? 'success' : 'already',
        text: res.message,
      });
    } catch (err) {
      const apiErr = err as ApiError;
      const payload = apiErr?.payload as Partial<AcceptPostResponse> | undefined;
      if (apiErr?.status === 409 && payload?.registration) {
        setRegistration(payload.registration);
        setBanner({
          tone: 'already',
          text: payload.message || 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
        });
      } else {
        setBanner({
          tone: 'error',
          text: apiErr?.message || 'Could not complete acceptance. Please retry.',
        });
      }
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden">
      <CyberBackground />

      <main className="relative z-10 mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <NxGenBrand subtitle="Host QR Verification" compact />
          <Link
            to="/host/dashboard"
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-[#161f29] px-3.5 py-2 text-xs font-semibold text-[#f0fdf4] transition hover:border-emerald-400/60"
          >
            <LayoutDashboard className="h-3.5 w-3.5 text-[#10b981]" />
            Host Dashboard
          </Link>
        </div>

        <section className="nx-surface-card rounded-2xl p-6 sm:p-8">
          {loading ? (
            <div className="flex flex-col items-center py-12 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-[#10b981]" />
              <p className="mt-3 text-sm text-[#94a3b8]">Verifying encrypted QR token...</p>
            </div>
          ) : (
            <div className="space-y-5">
              {hostEmail && (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/20 bg-[#111820] px-3.5 py-2 text-xs text-[#94a3b8]">
                  <span>Authenticated Host</span>
                  <span className="font-mono text-[#10b981]">{hostEmail}</span>
                </div>
              )}

              {banner && (
                <div
                  role="alert"
                  className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 text-sm font-medium ${
                    banner.tone === 'success'
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                      : banner.tone === 'already'
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-100'
                  }`}
                >
                  {banner.tone === 'success' ? (
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#10b981]" />
                  ) : banner.tone === 'already' ? (
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                  )}
                  <div>
                    <p className="font-bold tracking-wide">{banner.text}</p>
                    {registration?.status === 'ACCEPTED' && registration.acceptedAt && (
                      <p className="mt-1 text-xs opacity-85">
                        Accepted by{' '}
                        <span className="font-mono">
                          {registration.acceptedByEmail || registration.acceptedBy || 'Authorized Host'}
                        </span>{' '}
                        at {formatDateTime(registration.acceptedAt)}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {registration && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/15 pb-4">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-[#94a3b8]">
                        Student Verification Record
                      </p>
                      <h1 className="mt-0.5 text-xl font-bold text-[#f0fdf4] sm:text-2xl">
                        {registration.name}
                      </h1>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wider ${
                        registration.status === 'ACCEPTED'
                          ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                          : 'border-lime-400/45 bg-lime-400/15 text-[#a3e635]'
                      }`}
                    >
                      {registration.status === 'ACCEPTED' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <Loader2 className="h-3.5 w-3.5" />
                      )}
                      {registration.status}
                    </span>
                  </div>

                  <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                    <div className="rounded-xl border border-emerald-500/15 bg-[#111820] p-3">
                      <dt className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
                        <Hash className="h-3.5 w-3.5 text-[#10b981]" /> Roll Number
                      </dt>
                      <dd className="mt-1 font-mono font-semibold text-[#f0fdf4]">
                        {registration.rollNumber}
                      </dd>
                    </div>

                    <div className="rounded-xl border border-emerald-500/15 bg-[#111820] p-3">
                      <dt className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
                        <Mail className="h-3.5 w-3.5 text-[#10b981]" /> Email
                      </dt>
                      <dd className="mt-1 break-all font-medium text-[#f0fdf4]">
                        {registration.email}
                      </dd>
                    </div>

                    <div className="rounded-xl border border-emerald-500/15 bg-[#111820] p-3">
                      <dt className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
                        <User className="h-3.5 w-3.5 text-[#10b981]" /> Branch &amp; Section
                      </dt>
                      <dd className="mt-1 font-semibold text-[#f0fdf4]">
                        {registration.branch} &bull; Section {registration.section}
                      </dd>
                    </div>

                    <div className="rounded-xl border border-emerald-500/15 bg-[#111820] p-3">
                      <dt className="flex items-center gap-1.5 text-xs text-[#94a3b8]">
                        <Calendar className="h-3.5 w-3.5 text-[#10b981]" /> Registration Date
                      </dt>
                      <dd className="mt-1 text-xs font-medium text-[#f0fdf4]">
                        {formatDateTime(registration.createdAt)}
                      </dd>
                    </div>
                  </dl>

                  {registration.status === 'PENDING' && (
                    <button
                      type="button"
                      disabled={accepting}
                      onClick={() => void handleAccept()}
                      className="nx-glow-btn mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-5 py-4 text-sm font-bold tracking-wide"
                    >
                      {accepting ? (
                        <>
                          <Loader2 className="h-5 w-5 animate-spin" />
                          Confirming Atomic Acceptance...
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-5 w-5" />
                          ACCEPT REGISTRATION
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-500/15 pt-4 text-xs">
                <Link
                  to="/host/dashboard"
                  className="inline-flex items-center gap-1.5 text-[#94a3b8] transition hover:text-[#10b981]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Return to Scanner &amp; Dashboard
                </Link>
                <button
                  type="button"
                  onClick={() => void loadVerification()}
                  className="text-emerald-400 transition hover:text-[#a3e635]"
                >
                  Refresh Status
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
