import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  ArrowLeft,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { changePasswordSchema, type ChangePasswordInput } from '../../shared/validation';
import { CyberBackground } from '../components/CyberBackground';
import { NxGenBrand } from '../components/NxGenBrand';
import { apiRequest, type ApiError } from '../lib/apiClient';
import { getBrowserSupabaseClient, isSupabaseBrowserConfigured } from '../lib/supabaseClient';

const loginSchema = z.object({
  email: z.string().trim().email('Enter your authorized NxGen host email.'),
  password: z.string().min(1, 'Password is required.'),
});

type LoginInput = z.infer<typeof loginSchema>;

interface HostSessionResponse {
  host: {
    id: string;
    email: string;
    fullName: string;
    role: 'host' | 'admin';
    isActive: boolean;
    mustChangePassword: boolean;
  };
}

export function HostLoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = searchParams.get('redirect');
  const safeRedirect =
    redirectTarget && redirectTarget.startsWith('/') && !redirectTarget.startsWith('//')
      ? redirectTarget
      : '/host/dashboard';

  const [checkingSession, setCheckingSession] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [passwordStep, setPasswordStep] = useState<{
    email: string;
    accessToken: string;
  } | null>(null);

  const loginForm = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const passwordForm = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
  });

  // Check if user already has an active authorized host session
  useEffect(() => {
    let active = true;
    const checkExisting = async () => {
      if (!isSupabaseBrowserConfigured) {
        if (active) setCheckingSession(false);
        return;
      }
      try {
        const supabase = getBrowserSupabaseClient();
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) {
          if (active) setCheckingSession(false);
          return;
        }

        const res = await apiRequest<HostSessionResponse>('/api/host/session', {
          accessToken: token,
        });
        if (!active) return;

        if (res.host.mustChangePassword) {
          setPasswordStep({ email: res.host.email, accessToken: token });
          setCheckingSession(false);
          return;
        }

        navigate(safeRedirect, { replace: true });
      } catch {
        if (active) setCheckingSession(false);
      }
    };

    void checkExisting();
    return () => {
      active = false;
    };
  }, [navigate, safeRedirect]);

  const onLoginSubmit = async (values: LoginInput) => {
    setAuthError(null);
    if (!isSupabaseBrowserConfigured) {
      setAuthError('Supabase client environment variables are not configured.');
      return;
    }

    try {
      const supabase = getBrowserSupabaseClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });

      if (error || !data.session) {
        setAuthError(error?.message || 'Invalid host email or password.');
        return;
      }

      const accessToken = data.session.access_token;
      try {
        const sessionInfo = await apiRequest<HostSessionResponse>('/api/host/session', {
          accessToken,
        });

        if (sessionInfo.host.mustChangePassword) {
          passwordForm.setValue('currentPassword', values.password);
          setPasswordStep({
            email: sessionInfo.host.email,
            accessToken,
          });
          return;
        }

        navigate(safeRedirect, { replace: true });
      } catch (sessionErr) {
        await supabase.auth.signOut();
        const apiErr = sessionErr as ApiError;
        setAuthError(apiErr?.message || 'This account is not authorized to access the host portal.');
      }
    } catch {
      setAuthError('Network error while signing in. Please try again.');
    }
  };

  const onChangePasswordSubmit = async (values: ChangePasswordInput) => {
    if (!passwordStep) return;
    setAuthError(null);

    try {
      await apiRequest('/api/host/change-password', {
        method: 'POST',
        accessToken: passwordStep.accessToken,
        body: values,
      });

      // Refresh auth session cleanly with the newly set password
      const supabase = getBrowserSupabaseClient();
      await supabase.auth.signInWithPassword({
        email: passwordStep.email,
        password: values.newPassword,
      });

      navigate(safeRedirect, { replace: true });
    } catch (err) {
      const apiErr = err as ApiError;
      setAuthError(apiErr?.message || 'Failed to update temporary password.');
    }
  };

  const handleSignOutFromPasswordStep = async () => {
    if (isSupabaseBrowserConfigured) {
      await getBrowserSupabaseClient().auth.signOut();
    }
    setPasswordStep(null);
    setAuthError(null);
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden">
      <CyberBackground />

      <main className="relative z-10 mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
        <Link
          to="/"
          className="mb-6 inline-flex w-fit items-center gap-1.5 text-xs font-medium text-[#94a3b8] transition hover:text-[#10b981]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Student Registration
        </Link>

        <section className="nx-surface-card rounded-2xl p-6 sm:p-8">
          <div className="mb-6">
            <NxGenBrand subtitle="Authorized Host & Admin Access" compact />
          </div>

          {checkingSession ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#10b981]" />
              <p className="mt-3 text-sm text-[#94a3b8]">Verifying host session...</p>
            </div>
          ) : passwordStep ? (
            <div>
              <div className="mb-4 rounded-xl border border-lime-400/35 bg-lime-400/10 p-3.5 text-xs leading-relaxed text-[#f0fdf4]">
                <p className="font-semibold text-[#a3e635]">Temporary Password Rotation Required</p>
                <p className="mt-1 text-[#94a3b8]">
                  Signed in as <span className="font-mono text-[#f0fdf4]">{passwordStep.email}</span>.
                  Choose a strong private password before entering the verification console.
                </p>
              </div>

              <form
                onSubmit={passwordForm.handleSubmit(onChangePasswordSubmit)}
                noValidate
                className="space-y-4"
              >
                <div>
                  <label
                    htmlFor="cp-current"
                    className="mb-1.5 block text-xs font-medium text-[#f0fdf4]"
                  >
                    Temporary Password
                  </label>
                  <input
                    id="cp-current"
                    type="password"
                    {...passwordForm.register('currentPassword')}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-2.5 text-sm text-[#f0fdf4] focus:border-[#10b981] focus:outline-none"
                  />
                  {passwordForm.formState.errors.currentPassword && (
                    <p className="mt-1 text-xs text-rose-400">
                      {passwordForm.formState.errors.currentPassword.message}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="cp-new"
                    className="mb-1.5 block text-xs font-medium text-[#f0fdf4]"
                  >
                    New Private Password
                  </label>
                  <input
                    id="cp-new"
                    type="password"
                    placeholder="Min 10 chars, upper, lower, digit & symbol"
                    {...passwordForm.register('newPassword')}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-2.5 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/50 focus:border-[#10b981] focus:outline-none"
                  />
                  {passwordForm.formState.errors.newPassword && (
                    <p className="mt-1 text-xs text-rose-400">
                      {passwordForm.formState.errors.newPassword.message}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="cp-confirm"
                    className="mb-1.5 block text-xs font-medium text-[#f0fdf4]"
                  >
                    Confirm New Password
                  </label>
                  <input
                    id="cp-confirm"
                    type="password"
                    {...passwordForm.register('confirmPassword')}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-2.5 text-sm text-[#f0fdf4] focus:border-[#10b981] focus:outline-none"
                  />
                  {passwordForm.formState.errors.confirmPassword && (
                    <p className="mt-1 text-xs text-rose-400">
                      {passwordForm.formState.errors.confirmPassword.message}
                    </p>
                  )}
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span>{authError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={passwordForm.formState.isSubmitting}
                  className="nx-glow-btn flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold"
                >
                  {passwordForm.formState.isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4" />
                  )}
                  SET NEW PASSWORD &amp; CONTINUE
                </button>

                <button
                  type="button"
                  onClick={() => void handleSignOutFromPasswordStep()}
                  className="w-full text-center text-xs text-[#94a3b8] transition hover:text-[#f0fdf4]"
                >
                  Cancel and sign in with a different host account
                </button>
              </form>
            </div>
          ) : (
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#f0fdf4]">Host Sign In</h1>
              <p className="mt-1 text-xs text-[#94a3b8]">
                Sign in with your assigned NxGen host or administrator credentials.
              </p>

              <form
                onSubmit={loginForm.handleSubmit(onLoginSubmit)}
                noValidate
                className="mt-5 space-y-4"
              >
                <div>
                  <label
                    htmlFor="host-email"
                    className="mb-1.5 block text-xs font-medium text-[#f0fdf4]"
                  >
                    Host Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-emerald-400/70" />
                    <input
                      id="host-email"
                      type="email"
                      autoComplete="username"
                      placeholder="host01@nxgen.in"
                      {...loginForm.register('email')}
                      className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] py-3 pr-4 pl-10 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/50 focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    />
                  </div>
                  {loginForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-rose-400">
                      {loginForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="host-password"
                    className="mb-1.5 block text-xs font-medium text-[#f0fdf4]"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-emerald-400/70" />
                    <input
                      id="host-password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Enter your individual password"
                      {...loginForm.register('password')}
                      className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] py-3 pr-4 pl-10 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/50 focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    />
                  </div>
                  {loginForm.formState.errors.password && (
                    <p className="mt-1 text-xs text-rose-400">
                      {loginForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span>{authError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loginForm.formState.isSubmitting}
                  className="nx-glow-btn flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold"
                >
                  {loginForm.formState.isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Authenticating...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      SIGN IN TO HOST CONSOLE
                    </>
                  )}
                </button>
              </form>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
