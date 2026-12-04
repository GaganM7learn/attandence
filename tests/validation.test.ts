import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { resolvePublicBaseUrl } from '../api/_lib/env';
import {
  BRANCHES,
  SECTIONS,
  changePasswordSchema,
  extractQrTokenFromInput,
  normalizeRollNumber,
  registrationInputSchema,
} from '../shared/validation';

describe('NxGen Validation, Normalization & Security Config', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('normalizes roll numbers across spaces and letter casing', () => {
    expect(normalizeRollNumber('  24 cse 042 ')).toBe('24CSE042');
    expect(normalizeRollNumber('24Cse042')).toBe('24CSE042');
    expect(normalizeRollNumber('24cs/01-a')).toBe('24CS/01-A');
  });

  it('enforces exact dropdown values for Section and Branch', () => {
    expect(SECTIONS).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'OTHER']);
    expect(BRANCHES).toEqual(['CSE', 'CSD+CCE', 'AI/ML', 'ECE', 'ICB', 'MECH']);

    const valid = registrationInputSchema.safeParse({
      name: '  Aarav   Sharma ',
      rollNumber: ' 24 cs 101 ',
      email: ' Aarav@College.EDU ',
      section: 'OTHER',
      branch: 'CSD+CCE',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.name).toBe('Aarav Sharma');
      expect(valid.data.rollNumber).toBe('24CS101');
      expect(valid.data.email).toBe('aarav@college.edu');
    }

    expect(
      registrationInputSchema.safeParse({
        name: 'Aarav',
        rollNumber: '24CS101',
        email: 'not-an-email',
        section: 'A',
        branch: 'CSE',
      }).success
    ).toBe(false);

    expect(
      registrationInputSchema.safeParse({
        name: 'Aarav',
        rollNumber: '24CS101',
        email: 'aarav@nxgen.in',
        section: 'K',
        branch: 'CSE',
      }).success
    ).toBe(false);

    expect(
      registrationInputSchema.safeParse({
        name: 'Aarav',
        rollNumber: '24CS101',
        email: 'aarav@nxgen.in',
        section: 'A',
        branch: 'CIVIL',
      }).success
    ).toBe(false);
  });

  it('extracts QR tokens cleanly from full public verification URLs and raw tokens', () => {
    const sampleToken = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd';
    expect(extractQrTokenFromInput(`https://nxgen-live.vercel.app/verify/${sampleToken}`)).toBe(
      sampleToken
    );
    expect(extractQrTokenFromInput(sampleToken)).toBe(sampleToken);
    expect(extractQrTokenFromInput('too-short')).toBeNull();
    expect(extractQrTokenFromInput('https://evil.example/verify/bad token with spaces')).toBeNull();
  });

  it('enforces strong host password replacement rules', () => {
    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'TempPass#123',
        newPassword: 'TempPass#123',
        confirmPassword: 'TempPass#123',
      }).success
    ).toBe(false);

    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'TempPass#123',
        newPassword: 'weak',
        confirmPassword: 'weak',
      }).success
    ).toBe(false);

    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'TempPass#123',
        newPassword: 'StrongHostPass#2026',
        confirmPassword: 'StrongHostPass#2026',
      }).success
    ).toBe(true);
  });

  it('rejects localhost, placeholder, malformed, or non-https PUBLIC_USER_URL in production', () => {
    process.env.VERCEL_ENV = 'production';
    process.env.PUBLIC_USER_URL = 'http://localhost:5173';
    expect(() => resolvePublicBaseUrl()).toThrow(/PUBLIC_USER_URL/);

    process.env.PUBLIC_USER_URL = 'https://YOUR-DOMAIN.vercel.app';
    expect(() => resolvePublicBaseUrl()).toThrow(/PUBLIC_USER_URL/);

    process.env.PUBLIC_USER_URL = 'http://nxgen-attendance.vercel.app';
    expect(() => resolvePublicBaseUrl()).toThrow(/https/);

    process.env.PUBLIC_USER_URL = 'not-a-valid-url';
    expect(() => resolvePublicBaseUrl()).toThrow(/valid URL/);

    process.env.PUBLIC_USER_URL = 'https://nxgen-attendance.vercel.app/';
    expect(resolvePublicBaseUrl()).toBe('https://nxgen-attendance.vercel.app');
  });

  it('never leaks private secrets or NexGen typo inside frontend src/ files', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else files.push(full);
      }
    };
    walk(srcDir);

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(content).not.toContain('SESSION_SECRET');
      expect(content).not.toMatch(/NexGen/);
    }
  });
});
