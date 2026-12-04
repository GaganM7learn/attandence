import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import {
  BRANCHES,
  SECTIONS,
  normalizeRollNumber,
  recoveryInputSchema,
  registrationInputSchema,
  type RecoveryInput,
  type RegistrationInput,
} from '../../shared/validation';
import { CyberBackground } from '../components/CyberBackground';
import { HostPortalStar } from '../components/HostPortalStar';
import { NxGenBrand } from '../components/NxGenBrand';
import { apiRequest, type ApiError } from '../lib/apiClient';

interface RegistrationRecord {
  id: string;
  name: string;
  rollNumber: string;
  email: string;
  section: string;
  branch: string;
  status: 'PENDING' | 'ACCEPTED';
  createdAt: string;
  acceptedAt?: string | null;
}

interface RegisterApiResponse {
  registration: RegistrationRecord;
  qr: {
    token: string;
    verifyUrl: string;
    dataUrl: string;
  };
  message: string;
}

interface RecoverApiResponse {
  status: 'PENDING' | 'ACCEPTED';
  rotated: boolean;
  registration: RegistrationRecord;
  qr: {
    token: string;
    verifyUrl: string;
    dataUrl: string;
  } | null;
  message: string;
}

function getLocalTokenKey(rollNumber: string): string {
  return `nxgen_qr_token_${normalizeRollNumber(rollNumber)}`;
}

function saveLocalToken(rollNumber: string, token: string): void {
  try {
    localStorage.setItem(getLocalTokenKey(rollNumber), token);
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

function readLocalToken(rollNumber: string): string | undefined {
  try {
    return localStorage.getItem(getLocalTokenKey(rollNumber)) || undefined;
  } catch {
    return undefined;
  }
}

function formatDisplayDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function StudentRegisterPage() {
  const [mode, setMode] = useState<'register' | 'recover'>('register');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [passResult, setPassResult] = useState<{
    registration: RegistrationRecord;
    qrDataUrl: string | null;
    message: string;
    rotated?: boolean;
  } | null>(null);

  const registerForm = useForm<RegistrationInput>({
    resolver: zodResolver(registrationInputSchema),
    mode: 'onBlur',
    defaultValues: {
      name: '',
      rollNumber: '',
      email: '',
      section: '' as RegistrationInput['section'],
      branch: '' as RegistrationInput['branch'],
    },
  });

  const recoverForm = useForm<RecoveryInput>({
    resolver: zodResolver(recoveryInputSchema),
    mode: 'onBlur',
    defaultValues: {
      rollNumber: '',
      email: '',
    },
  });

  const watchedRoll = registerForm.watch('rollNumber');
  const normalizedRollPreview = watchedRoll ? normalizeRollNumber(watchedRoll) : '';

  const onSubmitRegistration = async (values: RegistrationInput) => {
    setSubmitError(null);
    try {
      const response = await apiRequest<RegisterApiResponse>('/api/registrations/register', {
        method: 'POST',
        body: values,
      });

      saveLocalToken(response.registration.rollNumber, response.qr.token);
      setPassResult({
        registration: response.registration,
        qrDataUrl: response.qr.dataUrl,
        message: response.message,
      });
    } catch (err) {
      const apiErr = err as ApiError;
      // Preserve form data automatically in React Hook Form; show retryable message
      setSubmitError(
        apiErr?.message ||
          'Network error while saving your registration. Your form details are preserved—please retry.'
      );
    }
  };

  const onSubmitRecovery = async (values: RecoveryInput) => {
    setRecoverError(null);
    try {
      const localToken = readLocalToken(values.rollNumber);
      const response = await apiRequest<RecoverApiResponse>('/api/registrations/recover', {
        method: 'POST',
        body: {
          rollNumber: values.rollNumber,
          email: values.email,
          ...(localToken ? { localToken } : {}),
        },
      });

      if (response.qr?.token) {
        saveLocalToken(response.registration.rollNumber, response.qr.token);
      }

      setPassResult({
        registration: response.registration,
        qrDataUrl: response.qr?.dataUrl ?? null,
        message: response.message,
        rotated: response.rotated,
      });
    } catch (err) {
      const apiErr = err as ApiError;
      setRecoverError(
        apiErr?.message || 'Unable to recover your QR pass right now. Please try again.'
      );
    }
  };

  const handleDownloadQrPng = () => {
    if (!passResult?.qrDataUrl) return;
    const link = document.createElement('a');
    link.href = passResult.qrDataUrl;
    link.download = `nxgen-qr-${passResult.registration.rollNumber}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const resetToForm = (targetMode: 'register' | 'recover') => {
    setPassResult(null);
    setSubmitError(null);
    setRecoverError(null);
    setMode(targetMode);
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden">
      <CyberBackground />
      <HostPortalStar />

      <main className="relative z-10 mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-4 py-12 sm:px-6">
        {/* Top Header */}
        <header className="mb-6 flex flex-col items-center text-center">
          <NxGenBrand subtitle="Student QR Registration & Verification Pass" />
          <h1 className="mt-5 text-2xl font-bold tracking-tight text-[#f0fdf4] sm:text-3xl">
            Event Check-In Registration
          </h1>
          <p className="mt-2 max-w-lg text-sm text-[#94a3b8]">
            Submit your details once to generate a cryptographically secured QR verification pass for
            authorized NxGen hosts.
          </p>
        </header>

        {/* Pass Display View (Confirmed by Central Database) */}
        {passResult ? (
          <section
            aria-live="polite"
            className="nx-surface-card rounded-2xl p-6 transition-all duration-300 sm:p-8"
          >
            <div className="flex flex-col items-center text-center">
              <div
                className={`mb-3 inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs font-semibold uppercase tracking-wider ${
                  passResult.registration.status === 'ACCEPTED'
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-lime-400/40 bg-lime-400/10 text-[#a3e635]'
                }`}
              >
                {passResult.registration.status === 'ACCEPTED' ? (
                  <ShieldCheck className="h-4 w-4" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                Status: {passResult.registration.status}
              </div>

              <h2 className="text-xl font-bold text-[#f0fdf4] sm:text-2xl">
                {passResult.registration.name}
              </h2>
              <p className="mt-1 font-mono text-sm font-semibold tracking-wider text-[#10b981]">
                {passResult.registration.rollNumber}
              </p>
              <p className="mt-1 text-xs text-[#94a3b8]">
                {passResult.registration.branch} &bull; Section {passResult.registration.section}
              </p>

              <p className="mt-4 max-w-md rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 text-sm leading-relaxed text-[#f0fdf4]">
                {passResult.message}
              </p>

              {passResult.qrDataUrl ? (
                <div className="mt-6 flex flex-col items-center">
                  <div className="rounded-2xl border-2 border-emerald-500/50 bg-white p-3 shadow-[0_0_32px_-6px_rgba(16,185,129,0.65)]">
                    <img
                      src={passResult.qrDataUrl}
                      alt={`NxGen QR verification pass for ${passResult.registration.rollNumber}`}
                      className="h-56 w-56 sm:h-64 sm:w-64"
                    />
                  </div>
                  <p className="mt-3 text-xs text-[#94a3b8]">
                    QR payload contains only your encrypted verification token (zero personal info).
                  </p>
                  {passResult.rotated && (
                    <p className="mt-1.5 text-xs font-medium text-[#a3e635]">
                      Note: Previous QR copies for this roll number have been deactivated.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadQrPng}
                    className="nx-glow-btn mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold sm:w-auto"
                  >
                    <Download className="h-4 w-4" />
                    Download QR as PNG
                  </button>
                </div>
              ) : (
                <div className="mt-6 w-full max-w-sm rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-sm text-emerald-100">
                  <p className="font-semibold">Already Verified &amp; Accepted</p>
                  <p className="mt-1 text-xs text-emerald-200/80">
                    Accepted on {formatDisplayDate(passResult.registration.acceptedAt)}
                  </p>
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 border-t border-emerald-500/15 pt-5">
                <button
                  type="button"
                  onClick={() => {
                    registerForm.reset();
                    resetToForm('register');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-[#111820] px-4 py-2 text-xs font-medium text-[#94a3b8] transition hover:border-emerald-400/50 hover:text-[#f0fdf4]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Register Another Student
                </button>
              </div>
            </div>
          </section>
        ) : (
          <section className="nx-surface-card rounded-2xl p-5 sm:p-8">
            {/* Mode Switcher */}
            <div
              role="tablist"
              aria-label="Registration options"
              className="mb-6 grid grid-cols-2 gap-2 rounded-xl border border-emerald-500/20 bg-[#111820] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => {
                  setMode('register');
                  setRecoverError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  mode === 'register'
                    ? 'bg-emerald-500/20 text-[#f0fdf4] shadow-[0_0_16px_-4px_rgba(16,185,129,0.5)]'
                    : 'text-[#94a3b8] hover:text-[#f0fdf4]'
                }`}
              >
                <UserPlus className="h-4 w-4 text-[#10b981]" />
                New Registration
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'recover'}
                onClick={() => {
                  setMode('recover');
                  setSubmitError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  mode === 'recover'
                    ? 'bg-emerald-500/20 text-[#f0fdf4] shadow-[0_0_16px_-4px_rgba(16,185,129,0.5)]'
                    : 'text-[#94a3b8] hover:text-[#f0fdf4]'
                }`}
              >
                <KeyRound className="h-4 w-4 text-[#a3e635]" />
                Recover My QR
              </button>
            </div>

            {mode === 'register' ? (
              <form
                onSubmit={registerForm.handleSubmit(onSubmitRegistration)}
                noValidate
                className="space-y-4"
              >
                {/* Full Name */}
                <div>
                  <label htmlFor="reg-name" className="mb-1.5 block text-sm font-medium text-[#f0fdf4]">
                    Full Name <span className="text-[#a3e635]">*</span>
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Enter your full name"
                    {...registerForm.register('name')}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/55 transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                  />
                  {registerForm.formState.errors.name && (
                    <p className="mt-1 text-xs text-rose-400">
                      {registerForm.formState.errors.name.message}
                    </p>
                  )}
                </div>

                {/* Roll Number & Email */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="reg-roll"
                      className="mb-1.5 block text-sm font-medium text-[#f0fdf4]"
                    >
                      Roll Number <span className="text-[#a3e635]">*</span>
                    </label>
                    <input
                      id="reg-roll"
                      type="text"
                      autoCapitalize="characters"
                      placeholder="e.g. 24CSE042"
                      {...registerForm.register('rollNumber')}
                      className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 font-mono text-sm text-[#f0fdf4] uppercase placeholder-[#94a3b8]/55 transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    />
                    {normalizedRollPreview && (
                      <p className="mt-1 text-[11px] text-[#94a3b8]">
                        Normalized ID:{' '}
                        <span className="font-mono text-[#10b981]">{normalizedRollPreview}</span>
                      </p>
                    )}
                    {registerForm.formState.errors.rollNumber && (
                      <p className="mt-1 text-xs text-rose-400">
                        {registerForm.formState.errors.rollNumber.message}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="mb-1.5 block text-sm font-medium text-[#f0fdf4]"
                    >
                      Email Address <span className="text-[#a3e635]">*</span>
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      autoComplete="email"
                      placeholder="student@college.edu"
                      {...registerForm.register('email')}
                      className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/55 transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    />
                    {registerForm.formState.errors.email && (
                      <p className="mt-1 text-xs text-rose-400">
                        {registerForm.formState.errors.email.message}
                      </p>
                    )}
                  </div>
                </div>

                {/* Branch & Section */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="reg-branch"
                      className="mb-1.5 block text-sm font-medium text-[#f0fdf4]"
                    >
                      Branch <span className="text-[#a3e635]">*</span>
                    </label>
                    <select
                      id="reg-branch"
                      {...registerForm.register('branch')}
                      className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 text-sm text-[#f0fdf4] transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    >
                      <option value="">Select branch</option>
                      {BRANCHES.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    {registerForm.formState.errors.branch && (
                      <p className="mt-1 text-xs text-rose-400">
                        {registerForm.formState.errors.branch.message}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-section"
                      className="mb-1.5 block text-sm font-medium text-[#f0fdf4]"
                    >
                      Section <span className="text-[#a3e635]">*</span>
                    </label>
                    <select
                      id="reg-section"
                      {...registerForm.register('section')}
                      className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 text-sm text-[#f0fdf4] transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    >
                      <option value="">Select section</option>
                      {SECTIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    {registerForm.formState.errors.section && (
                      <p className="mt-1 text-xs text-rose-400">
                        {registerForm.formState.errors.section.message}
                      </p>
                    )}
                  </div>
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div className="space-y-1">
                      <p>{submitError}</p>
                      {submitError.toLowerCase().includes('already registered') && (
                        <button
                          type="button"
                          onClick={() => {
                            const currentRoll = registerForm.getValues('rollNumber');
                            const currentEmail = registerForm.getValues('email');
                            if (currentRoll) recoverForm.setValue('rollNumber', currentRoll);
                            if (currentEmail) recoverForm.setValue('email', currentEmail);
                            setMode('recover');
                          }}
                          className="text-xs font-semibold text-[#a3e635] underline underline-offset-2"
                        >
                          Switch to Recover My QR &rarr;
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={registerForm.formState.isSubmitting}
                  className="nx-glow-btn mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-bold tracking-wide"
                >
                  {registerForm.formState.isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating Encrypted QR...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      SUBMIT REGISTRATION
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form
                onSubmit={recoverForm.handleSubmit(onSubmitRecovery)}
                noValidate
                className="space-y-4"
              >
                <p className="rounded-xl border border-emerald-500/20 bg-[#111820] px-4 py-3 text-xs leading-relaxed text-[#94a3b8]">
                  Already registered? Enter your exact <strong className="text-[#f0fdf4]">Roll Number</strong> and{' '}
                  <strong className="text-[#f0fdf4]">Registered Email</strong> to retrieve your QR pass
                  without creating a duplicate registration.
                </p>

                <div>
                  <label
                    htmlFor="rec-roll"
                    className="mb-1.5 block text-sm font-medium text-[#f0fdf4]"
                  >
                    Roll Number <span className="text-[#a3e635]">*</span>
                  </label>
                  <input
                    id="rec-roll"
                    type="text"
                    autoCapitalize="characters"
                    placeholder="Enter your roll number"
                    {...recoverForm.register('rollNumber')}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 font-mono text-sm text-[#f0fdf4] uppercase placeholder-[#94a3b8]/55 transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                  />
                  {recoverForm.formState.errors.rollNumber && (
                    <p className="mt-1 text-xs text-rose-400">
                      {recoverForm.formState.errors.rollNumber.message}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="rec-email"
                    className="mb-1.5 block text-sm font-medium text-[#f0fdf4]"
                  >
                    Registered Email Address <span className="text-[#a3e635]">*</span>
                  </label>
                  <input
                    id="rec-email"
                    type="email"
                    autoComplete="email"
                    placeholder="student@college.edu"
                    {...recoverForm.register('email')}
                    className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] px-4 py-3 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/55 transition focus:border-[#10b981] focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                  />
                  {recoverForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-rose-400">
                      {recoverForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                {recoverError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span>{recoverError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={recoverForm.formState.isSubmitting}
                  className="nx-glow-btn mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-bold tracking-wide"
                >
                  {recoverForm.formState.isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Verifying Details...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-4 w-4" />
                      VIEW MY QR PASS
                    </>
                  )}
                </button>
              </form>
            )}
          </section>
        )}

        <footer className="mt-6 text-center text-xs text-[#94a3b8]/75">
          NxGen Centralized Verification Platform &bull; Protected by PostgreSQL Constraints
        </footer>
      </main>
    </div>
  );
}
