#!/usr/bin/env node
/**
 * NxGen Secure Host & Administrator Provisioning Script
 *
 * Provisions:
 *  - 30 separate host accounts: host01@nxgen.in ... host30@nxgen.in (role = 'host')
 *  - 1 separate administrator account: admin@nxgen.in (role = 'admin')
 *
 * Security guarantees:
 *  - Generates cryptographically random, unique temporary passwords per account.
 *  - Requires every account to change its temporary password on first sign-in.
 *  - Writes initial credentials ONLY ONCE to credentials/host-credentials.private.csv (gitignored).
 *  - Never hardcodes passwords or exposes SUPABASE_SERVICE_ROLE_KEY to the frontend.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createClient } from '@supabase/supabase-js';

const ROOT_DIR = process.cwd();
const CREDENTIALS_DIR = path.join(ROOT_DIR, 'credentials');
const CSV_PATH = path.join(CREDENTIALS_DIR, 'host-credentials.private.csv');

function loadEnvFiles() {
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(ROOT_DIR, filename);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

function generateStrongTemporaryPassword(length = 16) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_+=';
  const all = upper + lower + digits + symbols;

  const pick = (charset) => charset[crypto.randomInt(0, charset.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }

  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function escapeCsvCell(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function listAllAuthUsers(supabase) {
  const byEmail = new Map();
  let page = 1;
  const perPage = 200;

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list existing auth users: ${error.message}`);
    }
    const users = data?.users ?? [];
    for (const user of users) {
      if (user.email) {
        byEmail.set(user.email.toLowerCase(), user);
      }
    }
    if (users.length < perPage) break;
    page += 1;
  }

  return byEmail;
}

function parseArgs(argv) {
  const args = {
    resetPasswords: false,
    adminEmail: process.env.NXGEN_ADMIN_EMAIL || 'admin@nxgen.in',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--reset-passwords') {
      args.resetPasswords = true;
    } else if (arg === '--admin-email' && argv[i + 1]) {
      args.adminEmail = argv[++i].trim().toLowerCase();
    }
  }
  return args;
}

async function main() {
  loadEnvFiles();
  const args = parseArgs(process.argv.slice(2));

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      'ERROR: Missing VITE_SUPABASE_URL (or SUPABASE_URL) or SUPABASE_SERVICE_ROLE_KEY in environment.'
    );
    process.exit(1);
  }

  if (fs.existsSync(CSV_PATH) && !args.resetPasswords) {
    console.error(
      `REFUSED: ${path.relative(ROOT_DIR, CSV_PATH)} already exists. Initial credentials are written only once to protect existing passwords.`
    );
    console.error(
      'If you intentionally want to rotate all temporary passwords and regenerate the CSV, re-run with: node scripts/provision-hosts.mjs --reset-passwords'
    );
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const existingUsers = await listAllAuthUsers(supabase);

  const accounts = [
    {
      email: args.adminEmail,
      fullName: 'NxGen Administrator',
      role: 'admin',
    },
    ...Array.from({ length: 30 }, (_, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      return {
        email: `host${num}@nxgen.in`,
        fullName: `NxGen Host ${num}`,
        role: 'host',
      };
    }),
  ];

  const generatedRows = [];

  for (const account of accounts) {
    const email = account.email.toLowerCase();
    const existing = existingUsers.get(email);
    const temporaryPassword = generateStrongTemporaryPassword(16);

    let userId;
    let actionTaken;

    if (!existing) {
      const { data, error } = await supabase.auth.admin.createUser({
        email,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: {
          full_name: account.fullName,
          role: account.role,
        },
      });
      if (error || !data?.user) {
        throw new Error(`Failed creating ${email}: ${error?.message || 'Unknown error'}`);
      }
      userId = data.user.id;
      actionTaken = 'CREATED';
    } else if (args.resetPasswords) {
      const { data, error } = await supabase.auth.admin.updateUserById(existing.id, {
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: {
          full_name: account.fullName,
          role: account.role,
        },
      });
      if (error || !data?.user) {
        throw new Error(`Failed resetting ${email}: ${error?.message || 'Unknown error'}`);
      }
      userId = data.user.id;
      actionTaken = 'PASSWORD_RESET';
    } else {
      userId = existing.id;
      actionTaken = 'EXISTING_PRESERVED';
    }

    const profilePayload = {
      id: userId,
      email,
      full_name: account.fullName,
      role: account.role,
      is_active: true,
      ...(actionTaken !== 'EXISTING_PRESERVED' ? { must_change_password: true } : {}),
    };

    const { error: profileError } = await supabase
      .from('host_profiles')
      .upsert(profilePayload, { onConflict: 'id' });

    if (profileError) {
      throw new Error(`Failed upserting host_profiles for ${email}: ${profileError.message}`);
    }

    generatedRows.push({
      email,
      role: account.role,
      fullName: account.fullName,
      temporaryPassword:
        actionTaken === 'EXISTING_PRESERVED' ? '[PRESERVED_EXISTING_PASSWORD]' : temporaryPassword,
      mustChangePassword: actionTaken === 'EXISTING_PRESERVED' ? 'unchanged' : 'true',
      status: actionTaken,
    });

    console.log(`[${actionTaken}] ${email} (${account.role})`);
  }

  fs.mkdirSync(CREDENTIALS_DIR, { recursive: true });
  const csvHeader = [
    'Email',
    'Role',
    'Full Name',
    'Temporary Password',
    'Must Change Password',
    'Provisioning Status',
  ];
  const csvLines = [
    csvHeader.join(','),
    ...generatedRows.map((row) =>
      [
        row.email,
        row.role,
        row.fullName,
        row.temporaryPassword,
        row.mustChangePassword,
        row.status,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];

  fs.writeFileSync(CSV_PATH, csvLines.join('\n') + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });

  console.log('\nProvisioning completed successfully.');
  console.log(`Saved private initial credentials ONCE to: ${path.relative(ROOT_DIR, CSV_PATH)}`);
  console.log('IMPORTANT: Distribute each host password individually and delete or store the CSV securely offline.');
}

main().catch((err) => {
  console.error('\nProvisioning failed:', err.message);
  process.exit(1);
});
