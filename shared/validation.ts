import { z } from 'zod';

export const SECTIONS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'OTHER'] as const;
export type SectionOption = (typeof SECTIONS)[number];

export const BRANCHES = ['CSE', 'CSD+CCE', 'AI/ML', 'ECE', 'ICB', 'MECH'] as const;
export type BranchOption = (typeof BRANCHES)[number];

export const REGISTRATION_STATUSES = ['PENDING', 'ACCEPTED'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const HOST_ROLES = ['host', 'admin'] as const;
export type HostRole = (typeof HOST_ROLES)[number];

export function normalizeRollNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeFullName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export const registrationInputSchema = z.object({
  name: z
    .string({ required_error: 'Full name is required.' })
    .transform(normalizeFullName)
    .refine((val) => val.length >= 2, 'Full name must be at least 2 characters.')
    .refine((val) => val.length <= 120, 'Full name must not exceed 120 characters.'),
  rollNumber: z
    .string({ required_error: 'Roll number is required.' })
    .transform(normalizeRollNumber)
    .refine((val) => val.length >= 2, 'Roll number is required.')
    .refine((val) => val.length <= 32, 'Roll number must not exceed 32 characters.')
    .refine(
      (val) => /^[A-Z0-9/_-]+$/.test(val),
      'Roll number may only contain letters, digits, hyphens, slashes, or underscores.'
    ),
  email: z
    .string({ required_error: 'Email address is required.' })
    .transform(normalizeEmail)
    .pipe(z.string().email('Please enter a valid email address.').max(180)),
  section: z.enum(SECTIONS, {
    errorMap: () => ({ message: 'Please select a valid section.' }),
  }),
  branch: z.enum(BRANCHES, {
    errorMap: () => ({ message: 'Please select a valid branch.' }),
  }),
});

export type RegistrationInput = z.infer<typeof registrationInputSchema>;

export const recoveryInputSchema = z.object({
  rollNumber: z
    .string({ required_error: 'Roll number is required.' })
    .transform(normalizeRollNumber)
    .refine((val) => val.length >= 2 && val.length <= 32, 'Enter a valid roll number.'),
  email: z
    .string({ required_error: 'Registered email address is required.' })
    .transform(normalizeEmail)
    .pipe(z.string().email('Enter a valid email address.').max(180)),
  localToken: z
    .string()
    .trim()
    .min(16)
    .max(256)
    .optional(),
});

export type RecoveryInput = z.infer<typeof recoveryInputSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current temporary password is required.'),
    newPassword: z
      .string()
      .min(10, 'New password must be at least 10 characters.')
      .max(128, 'New password is too long.')
      .refine((v) => /[A-Z]/.test(v), 'Include at least one uppercase letter.')
      .refine((v) => /[a-z]/.test(v), 'Include at least one lowercase letter.')
      .refine((v) => /[0-9]/.test(v), 'Include at least one number.')
      .refine((v) => /[^A-Za-z0-9]/.test(v), 'Include at least one special character.'),
    confirmPassword: z.string().min(1, 'Please confirm your new password.'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'New password and confirmation do not match.',
    path: ['confirmPassword'],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: 'New password must be different from your temporary password.',
    path: ['newPassword'],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const verifyTokenSchema = z.object({
  token: z
    .string()
    .trim()
    .min(20, 'Invalid verification token.')
    .max(256, 'Invalid verification token.')
    .regex(/^[A-Za-z0-9_-]+$/, 'Malformed verification token.'),
});

export const hostStatusUpdateSchema = z.object({
  isActive: z.boolean(),
});

export function extractQrTokenFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Support scanning full verification URL or entering raw token directly
  const verifyMarker = '/verify/';
  const markerIdx = trimmed.indexOf(verifyMarker);
  let candidate = trimmed;

  if (markerIdx !== -1) {
    candidate = trimmed.slice(markerIdx + verifyMarker.length);
    const qIdx = candidate.search(/[?#]/);
    if (qIdx !== -1) {
      candidate = candidate.slice(0, qIdx);
    }
    candidate = candidate.replace(/\/+$/, '');
  }

  const parsed = verifyTokenSchema.safeParse({ token: candidate });
  return parsed.success ? parsed.data.token : null;
}
