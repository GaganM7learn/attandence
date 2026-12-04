import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearLocalRateLimits } from '../api/_lib/rateLimit';
import { __setTestSupabaseClients, type AdminSupabaseClient } from '../api/_lib/supabase';
import adminExportExcelHandler from '../api/admin/export-excel';
import adminHostsHandler from '../api/admin/hosts';
import hostChangePasswordHandler from '../api/host/change-password';
import hostDashboardHandler from '../api/host/dashboard';
import hostSessionHandler from '../api/host/session';
import recoverHandler from '../api/registrations/recover';
import registerHandler from '../api/registrations/register';
import verifyHandler from '../api/verify/[token]';
import { InMemorySupabaseDatabase, invokeHandler } from './helpers/mockSupabase';

describe('NxGen End-to-End API, Concurrency, Auth & Excel Integration Tests', () => {
  let db: InMemorySupabaseDatabase;
  let adminToken: string;
  let hostTokens: string[];

  beforeEach(() => {
    process.env.VITE_SUPABASE_URL = 'https://test-project.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret-test';
    process.env.PUBLIC_USER_URL = 'https://nxgen-prod.vercel.app';
    process.env.SESSION_SECRET = 'super-secure-test-session-secret-0123456789';
    process.env.VERCEL_ENV = 'production';

    clearLocalRateLimits();
    db = new InMemorySupabaseDatabase();

    const admin = db.seedHost({
      email: 'admin@nxgen.in',
      fullName: 'NxGen Administrator',
      role: 'admin',
      mustChangePassword: false,
    });
    adminToken = admin.token;

    hostTokens = [];
    for (let i = 1; i <= 30; i++) {
      const num = String(i).padStart(2, '0');
      const seeded = db.seedHost({
        email: `host${num}@nxgen.in`,
        fullName: `NxGen Host ${num}`,
        role: 'host',
        mustChangePassword: false,
      });
      hostTokens.push(seeded.token);
    }

    const client = db.createSupabaseClient() as unknown as AdminSupabaseClient;
    __setTestSupabaseClients(client, () => client);
  });

  it('registers a student, hashes token only, embeds PUBLIC_USER_URL, and rejects duplicate normalized rolls', async () => {
    const res1 = await invokeHandler(registerHandler, {
      method: 'POST',
      body: {
        name: 'Priya Nair',
        rollNumber: ' 24 cse 007 ',
        email: 'Priya@College.Edu',
        section: 'B',
        branch: 'CSE',
      },
    });

    expect(res1.status).toBe(201);
    const body1 = res1.json as {
      registration: { rollNumber: string; status: string; name: string };
      qr: { token: string; verifyUrl: string; dataUrl: string };
      message: string;
    };
    expect(body1.registration.rollNumber).toBe('24CSE007');
    expect(body1.registration.status).toBe('PENDING');
    expect(body1.qr.verifyUrl).toBe(`https://nxgen-prod.vercel.app/verify/${body1.qr.token}`);
    expect(body1.qr.verifyUrl).not.toContain('Priya');
    expect(body1.qr.verifyUrl).not.toContain('24CSE007');
    expect(body1.qr.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(body1.message).toBe(
      'Registration submitted successfully. Please show this QR code to an authorized NxGen host for verification.'
    );

    // Ensure plaintext token is NOT stored in database
    expect(db.registrations).toHaveLength(1);
    expect(db.registrations[0].qr_token_hash).not.toBe(body1.qr.token);
    expect(db.registrations[0].qr_token_hash).toMatch(/^[a-f0-9]{64}$/);

    // Duplicate roll with different spacing/casing must be rejected with 409
    const resDup = await invokeHandler(registerHandler, {
      method: 'POST',
      body: {
        name: 'Duplicate Student',
        rollNumber: '24CSE 007',
        email: 'other@college.edu',
        section: 'A',
        branch: 'ECE',
      },
    });
    expect(resDup.status).toBe(409);
    expect(db.registrations).toHaveLength(1);
  });

  it('supports unlimited registrations beyond 53 students and server-side pagination', { timeout: 20000 }, async () => {
    const totalToCreate = 110;
    for (let i = 1; i <= totalToCreate; i++) {
      const res = await invokeHandler(registerHandler, {
        method: 'POST',
        headers: { 'x-forwarded-for': `198.51.100.${i}` },
        body: {
          name: `Student ${i}`,
          rollNumber: `24AIML${String(i).padStart(3, '0')}`,
          email: `student${i}@nxgen.in`,
          section: i % 2 === 0 ? 'A' : 'B',
          branch: 'AI/ML',
        },
      });
      expect(res.status).toBe(201);
    }

    expect(db.registrations).toHaveLength(110);

    const dash = await invokeHandler(hostDashboardHandler, {
      method: 'GET',
      query: { page: '2', pageSize: '20', branch: 'AI/ML' },
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(dash.status).toBe(200);
    const dashBody = dash.json as {
      stats: { totalRegistrations: number; activeHosts: number };
      registrations: unknown[];
      pagination: { totalItems: number; totalPages: number };
    };
    expect(dashBody.stats.totalRegistrations).toBe(110);
    expect(dashBody.stats.activeHosts).toBe(30);
    expect(dashBody.registrations).toHaveLength(20);
    expect(dashBody.pagination.totalItems).toBe(110);
    expect(dashBody.pagination.totalPages).toBe(6);
  });

  it('recovers QR pass without duplicates (preserves token on same device, rotates cross-device)', async () => {
    const regRes = await invokeHandler(registerHandler, {
      method: 'POST',
      body: {
        name: 'Karthik Rao',
        rollNumber: '24ECE019',
        email: 'karthik@college.edu',
        section: 'C',
        branch: 'ECE',
      },
    });
    const firstToken = (regRes.json as { qr: { token: string } }).qr.token;

    // Same-device recovery preserves existing QR token
    const sameDevice = await invokeHandler(recoverHandler, {
      method: 'POST',
      body: { rollNumber: '24ece 019', email: 'KARTHIK@college.edu', localToken: firstToken },
    });
    expect(sameDevice.status).toBe(200);
    expect((sameDevice.json as { rotated: boolean; qr: { token: string } }).rotated).toBe(false);
    expect((sameDevice.json as { qr: { token: string } }).qr.token).toBe(firstToken);

    // Cross-device recovery issues fresh token and invalidates old token hash
    const newDevice = await invokeHandler(recoverHandler, {
      method: 'POST',
      body: { rollNumber: '24ECE019', email: 'karthik@college.edu' },
    });
    expect(newDevice.status).toBe(200);
    const newDeviceBody = newDevice.json as { rotated: boolean; qr: { token: string } };
    expect(newDeviceBody.rotated).toBe(true);
    expect(newDeviceBody.qr.token).not.toBe(firstToken);
    expect(db.registrations).toHaveLength(1);

    // Old token fails verification; new token succeeds
    const oldVerify = await invokeHandler(verifyHandler, {
      method: 'GET',
      query: { token: firstToken },
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(oldVerify.status).toBe(404);

    const newVerify = await invokeHandler(verifyHandler, {
      method: 'GET',
      query: { token: newDeviceBody.qr.token },
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(newVerify.status).toBe(200);
  });

  it('handles simultaneous concurrent QR acceptances atomically — exactly one host succeeds', async () => {
    const regRes = await invokeHandler(registerHandler, {
      method: 'POST',
      body: {
        name: 'Concurrent Test Student',
        rollNumber: '24ICB055',
        email: 'concurrent@college.edu',
        section: 'D',
        branch: 'ICB',
      },
    });
    const qrToken = (regRes.json as { qr: { token: string } }).qr.token;

    // 10 different hosts scan & press ACCEPT simultaneously
    const results = await Promise.all(
      hostTokens.slice(0, 10).map((token) =>
        invokeHandler(verifyHandler, {
          method: 'POST',
          query: { token: qrToken },
          headers: { authorization: `Bearer ${token}` },
        })
      )
    );

    const acceptedResponses = results.filter((r) => r.status === 200);
    const alreadyAcceptedResponses = results.filter((r) => r.status === 409);

    expect(acceptedResponses).toHaveLength(1);
    expect(alreadyAcceptedResponses).toHaveLength(9);

    for (const conflict of alreadyAcceptedResponses) {
      expect((conflict.json as { message: string }).message).toBe(
        'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.'
      );
    }

    expect(db.acceptanceLogs).toHaveLength(1);
    expect(db.registrations[0].status).toBe('ACCEPTED');
  });

  it('enforces all 30 host logins, temp password change requirement, host disabling & unauthorized blocks', async () => {
    // Public user cannot access verification, dashboard, admin, or Excel
    for (const [handler, method] of [
      [verifyHandler, 'GET'],
      [hostDashboardHandler, 'GET'],
      [adminHostsHandler, 'GET'],
      [adminExportExcelHandler, 'GET'],
    ] as const) {
      const r = await invokeHandler(handler, { method, query: { token: 'a'.repeat(32) } });
      expect(r.status).toBe(401);
    }

    // Verify all 30 individual hosts can sign into session & dashboard
    for (let i = 0; i < 30; i++) {
      const s = await invokeHandler(hostSessionHandler, {
        method: 'GET',
        headers: { authorization: `Bearer ${hostTokens[i]}` },
      });
      expect(s.status).toBe(200);
      expect((s.json as { host: { email: string } }).host.email).toBe(
        `host${String(i + 1).padStart(2, '0')}@nxgen.in`
      );
    }

    // Regular host cannot access admin endpoints or Excel download
    const hostAdminAttempt = await invokeHandler(adminHostsHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(hostAdminAttempt.status).toBe(403);

    const hostExcelAttempt = await invokeHandler(adminExportExcelHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(hostExcelAttempt.status).toBe(403);

    // Host with must_change_password = true is blocked until password updated
    const freshHost = db.seedHost({
      email: 'host99@nxgen.in',
      fullName: 'Temp Host',
      role: 'host',
      password: 'OldTempPassword#1',
      mustChangePassword: true,
    });
    const blockedDash = await invokeHandler(hostDashboardHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${freshHost.token}` },
    });
    expect(blockedDash.status).toBe(403);

    const pwdUpdate = await invokeHandler(hostChangePasswordHandler, {
      method: 'POST',
      headers: { authorization: `Bearer ${freshHost.token}` },
      body: {
        currentPassword: 'OldTempPassword#1',
        newPassword: 'BrandNewHost#Password2026',
        confirmPassword: 'BrandNewHost#Password2026',
      },
    });
    expect(pwdUpdate.status).toBe(200);

    const unlockedDash = await invokeHandler(hostDashboardHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${freshHost.token}` },
    });
    expect(unlockedDash.status).toBe(200);

    // Admin can disable an individual host account and immediately block them
    const targetHostId = db.hostProfiles.find((h) => h.email === 'host05@nxgen.in')!.id;
    const disableRes = await invokeHandler(adminHostsHandler, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { hostId: targetHostId, isActive: false },
    });
    expect(disableRes.status).toBe(200);

    const disabledSession = await invokeHandler(hostSessionHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${hostTokens[4]}` },
    });
    expect(disabledSession.status).toBe(403);
  });

  it('generates valid formatted 1.xlsx workbook exclusively for administrator', async () => {
    const reg1 = await invokeHandler(registerHandler, {
      method: 'POST',
      body: {
        name: 'Meera Iyer',
        rollNumber: '24MECH003',
        email: 'meera@college.edu',
        section: 'J',
        branch: 'MECH',
      },
    });
    const qrToken = (reg1.json as { qr: { token: string } }).qr.token;

    await invokeHandler(verifyHandler, {
      method: 'POST',
      query: { token: qrToken },
      headers: { authorization: `Bearer ${hostTokens[1]}` },
    });

    const excelRes = await invokeHandler(adminExportExcelHandler, {
      method: 'GET',
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(excelRes.status).toBe(200);
    expect(excelRes.headers['content-disposition']).toBe('attachment; filename="1.xlsx"');
    expect(excelRes.buffer).toBeInstanceOf(Buffer);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(excelRes.buffer! as unknown as ArrayBuffer);
    const sheet = wb.getWorksheet('Student Registrations');
    expect(sheet).toBeDefined();
    expect(sheet!.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });

    const headerValues = sheet!.getRow(1).values as unknown[];
    expect(headerValues.slice(1)).toEqual([
      'S.No',
      'Name',
      'Roll Number',
      'Email',
      'Section',
      'Branch',
      'Registration Date',
      'Status',
      'Accepted By',
      'Acceptance Date',
    ]);
    expect(sheet!.getRow(1).getCell(1).font?.bold).toBe(true);

    const dataRow = sheet!.getRow(2).values as unknown[];
    expect(dataRow[1]).toBe(1);
    expect(dataRow[2]).toBe('Meera Iyer');
    expect(dataRow[3]).toBe('24MECH003');
    expect(dataRow[5]).toBe('J');
    expect(dataRow[6]).toBe('MECH');
    expect(dataRow[8]).toBe('ACCEPTED');
    expect(dataRow[9]).toBe('host02@nxgen.in');
  });
});
