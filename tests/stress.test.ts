import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalRateLimits } from '../api/_lib/rateLimit';
import { __setTestSupabaseClients, type AdminSupabaseClient } from '../api/_lib/supabase';
import adminExportExcelHandler from '../api/admin/export-excel';
import hostDashboardHandler from '../api/host/dashboard';
import hostSessionHandler from '../api/host/session';
import recoverHandler from '../api/registrations/recover';
import registerHandler from '../api/registrations/register';
import verifyHandler from '../api/verify/[token]';
import { apiRequest, type ApiError } from '../src/lib/apiClient';
import { InMemorySupabaseDatabase, invokeHandler } from './helpers/mockSupabase';

describe('NxGen Multi-Host Stress, Chaos & Scale Verification Suite', () => {
  let db: InMemorySupabaseDatabase;
  let adminToken: string;
  let hostTokens: string[];

  beforeEach(() => {
    process.env.VITE_SUPABASE_URL = 'https://test-project.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret-test';
    process.env.PUBLIC_USER_URL = 'https://nxgen-prod.vercel.app';
    process.env.SESSION_SECRET = 'stress-test-session-secret-0123456789abcdef';
    process.env.VERCEL_ENV = 'production';

    clearLocalRateLimits();
    db = new InMemorySupabaseDatabase();

    adminToken = db.seedHost({
      email: 'admin@nxgen.in',
      fullName: 'NxGen Administrator',
      role: 'admin',
      mustChangePassword: false,
    }).token;

    hostTokens = [];
    for (let i = 1; i <= 30; i++) {
      const num = String(i).padStart(2, '0');
      hostTokens.push(
        db.seedHost({
          email: `host${num}@nxgen.in`,
          fullName: `NxGen Host ${num}`,
          role: 'host',
          mustChangePassword: false,
        }).token
      );
    }

    const client = db.createSupabaseClient() as unknown as AdminSupabaseClient;
    __setTestSupabaseClients(client, () => client);
  });

  it('simulates 30 hosts logged in simultaneously & fetching dashboard without conflict', async () => {
    const start = performance.now();

    const [sessions, dashboards] = await Promise.all([
      Promise.all(
        hostTokens.map((token) =>
          invokeHandler(hostSessionHandler, {
            method: 'GET',
            headers: { authorization: `Bearer ${token}` },
          })
        )
      ),
      Promise.all(
        hostTokens.map((token) =>
          invokeHandler(hostDashboardHandler, {
            method: 'GET',
            query: { page: '1', pageSize: '20' },
            headers: { authorization: `Bearer ${token}` },
          })
        )
      ),
    ]);

    const elapsedMs = Math.round(performance.now() - start);
    expect(sessions.every((s) => s.status === 200)).toBe(true);
    expect(dashboards.every((d) => d.status === 200)).toBe(true);

    const uniqueEmails = new Set(
      sessions.map((s) => (s.json as { host: { email: string } }).host.email)
    );
    expect(uniqueEmails.size).toBe(30);
    console.info(`[STRESS] 30 simultaneous host sessions + dashboards: ${elapsedMs}ms`);
  });

  it('simulates 100 concurrent student registrations + duplicate roll race protection', async () => {
    const start = performance.now();

    // 100 unique students + 10 concurrent duplicate roll collisions on 24CSE001
    const uniquePromises = Array.from({ length: 100 }, (_, i) => {
      const idx = i + 1;
      return invokeHandler(registerHandler, {
        method: 'POST',
        headers: { 'x-forwarded-for': `10.0.1.${idx}` },
        body: {
          name: `Student ${idx}`,
          rollNumber: ` 24 cse ${String(idx).padStart(3, '0')} `,
          email: `student${idx}@nxgen.in`,
          section: ['A', 'B', 'C', 'D', 'OTHER'][idx % 5],
          branch: ['CSE', 'CSD+CCE', 'AI/ML', 'ECE', 'ICB', 'MECH'][idx % 6],
        },
      });
    });

    const results = await Promise.all(uniquePromises);
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(db.registrations).toHaveLength(100);

    // Concurrent duplicate collision test across whitespace/casing variants
    const dupRace = await Promise.all(
      ['24CSE001', '24 cse 001', ' 24Cse001 ', '24CSE001'].map((roll, idx) =>
        invokeHandler(registerHandler, {
          method: 'POST',
          headers: { 'x-forwarded-for': `10.0.2.${idx + 1}` },
          body: {
            name: `Dup Attempt ${idx}`,
            rollNumber: roll,
            email: `dup${idx}@nxgen.in`,
            section: 'A',
            branch: 'CSE',
          },
        })
      )
    );
    expect(dupRace.every((r) => r.status === 409)).toBe(true);
    expect(db.registrations).toHaveLength(100);

    console.info(`[STRESS] 100 concurrent registrations + 4 dup races: ${Math.round(performance.now() - start)}ms`);
  });

  it(
    'simulates 1,000 student registration requests in bursts, verifies pagination >1,000 rows, shared-NAT rate limit, and full 1.xlsx export',
    { timeout: 60000 },
    async () => {
      const tStart = performance.now();
      const latencies: number[] = [];
      let createdCount = 0;

      // 20 concurrent waves x 50 registrations = 1,000 registrations
      for (let wave = 0; wave < 20; wave++) {
        const waveStart = performance.now();
        const batch = await Promise.all(
          Array.from({ length: 50 }, (_, j) => {
            const num = wave * 50 + j + 1;
            const ipOctetA = Math.floor(num / 250) + 10;
            const ipOctetB = (num % 250) + 1;
            return invokeHandler(registerHandler, {
              method: 'POST',
              headers: { 'x-forwarded-for': `172.16.${ipOctetA}.${ipOctetB}` },
              body: {
                name: `Burst Student ${num}`,
                rollNumber: `24NX${String(num).padStart(4, '0')}`,
                email: `burst${num}@nxgen.in`,
                section: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'OTHER'][num % 11],
                branch: ['CSE', 'CSD+CCE', 'AI/ML', 'ECE', 'ICB', 'MECH'][num % 6],
              },
            });
          })
        );
        latencies.push(performance.now() - waveStart);
        createdCount += batch.filter((r) => r.status === 201).length;
      }

      const totalMs = Math.round(performance.now() - tStart);
      expect(createdCount).toBe(1000);
      expect(db.registrations).toHaveLength(1000);

      // Verify shared-NAT-IP rate limiter triggers cleanly at hit #41 (not silently dropping or crashing)
      const natBurst = await Promise.all(
        Array.from({ length: 45 }, (_, i) =>
          invokeHandler(registerHandler, {
            method: 'POST',
            headers: { 'x-forwarded-for': '203.0.113.99' },
            body: {
              name: `NAT Student ${i}`,
              rollNumber: `24NAT${String(i).padStart(3, '0')}`,
              email: `nat${i}@nxgen.in`,
              section: 'A',
              branch: 'CSE',
            },
          })
        )
      );
      const natCreated = natBurst.filter((r) => r.status === 201).length;
      const natRateLimited = natBurst.filter((r) => r.status === 429).length;
      expect(natCreated).toBe(40);
      expect(natRateLimited).toBe(5);
      expect(db.registrations).toHaveLength(1040);

      // Verify server-side pagination across 1,040 records (no unlimited dump)
      const page1 = await invokeHandler(hostDashboardHandler, {
        method: 'GET',
        query: { page: '1', pageSize: '50' },
        headers: { authorization: `Bearer ${hostTokens[0]}` },
      });
      const page21 = await invokeHandler(hostDashboardHandler, {
        method: 'GET',
        query: { page: '21', pageSize: '50' },
        headers: { authorization: `Bearer ${hostTokens[1]}` },
      });
      expect(page1.status).toBe(200);
      expect(page21.status).toBe(200);
      const p1Body = page1.json as { registrations: unknown[]; pagination: { totalItems: number; totalPages: number } };
      const p21Body = page21.json as { registrations: unknown[] };
      expect(p1Body.registrations).toHaveLength(50);
      expect(p1Body.pagination.totalItems).toBe(1040);
      expect(p1Body.pagination.totalPages).toBe(21);
      expect(p21Body.registrations).toHaveLength(40);

      // Verify multi-batch Excel export (>1,000 rows crossing Supabase 1,000-row batch boundary!)
      const exportStart = performance.now();
      const excelRes = await invokeHandler(adminExportExcelHandler, {
        method: 'GET',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const exportMs = Math.round(performance.now() - exportStart);
      expect(excelRes.status).toBe(200);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(excelRes.buffer! as unknown as ArrayBuffer);
      const sheet = wb.getWorksheet('Student Registrations')!;
      // 1 header row + 1,040 student rows = 1,041 rows
      expect(sheet.rowCount).toBe(1041);

      const avgWaveMs = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
      console.info(
        `[STRESS] 1,000 registrations in 20 waves: total=${totalMs}ms, avgWave(50)=${avgWaveMs}ms | 1,040-row Excel export=${exportMs}ms`
      );
    }
  );

  it('handles 30 hosts scanning same QR simultaneously, 30 scanning different QRs, repeated ACCEPT clicks & consistency', async () => {
    // Register 31 students
    const tokens: string[] = [];
    for (let i = 1; i <= 31; i++) {
      const r = await invokeHandler(registerHandler, {
        method: 'POST',
        headers: { 'x-forwarded-for': `192.0.2.${i}` },
        body: {
          name: `Verify Student ${i}`,
          rollNumber: `24VER${String(i).padStart(3, '0')}`,
          email: `ver${i}@nxgen.in`,
          section: 'A',
          branch: 'CSE',
        },
      });
      tokens.push((r.json as { qr: { token: string } }).qr.token);
    }

    // 1. All 30 hosts scan & press ACCEPT on student #1 simultaneously
    const sameTargetRace = await Promise.all(
      hostTokens.map((hostJwt) =>
        invokeHandler(verifyHandler, {
          method: 'POST',
          query: { token: tokens[0] },
          headers: { authorization: `Bearer ${hostJwt}` },
        })
      )
    );
    expect(sameTargetRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(sameTargetRace.filter((r) => r.status === 409)).toHaveLength(29);

    // 2. Repeated rapid ACCEPT clicks by the same host on already-accepted QR
    const repeatedClicks = await Promise.all(
      Array.from({ length: 10 }, () =>
        invokeHandler(verifyHandler, {
          method: 'POST',
          query: { token: tokens[0] },
          headers: { authorization: `Bearer ${hostTokens[0]}` },
        })
      )
    );
    expect(repeatedClicks.every((r) => r.status === 409)).toBe(true);

    // 3. All 30 hosts simultaneously scan & accept 30 DIFFERENT students (#2..#31)
    const distinctAccepts = await Promise.all(
      hostTokens.map((hostJwt, idx) =>
        invokeHandler(verifyHandler, {
          method: 'POST',
          query: { token: tokens[idx + 1] },
          headers: { authorization: `Bearer ${hostJwt}` },
        })
      )
    );
    expect(distinctAccepts.every((r) => r.status === 200)).toBe(true);
    expect(db.acceptanceLogs).toHaveLength(31);
    expect(db.registrations.every((r) => r.status === 'ACCEPTED')).toBe(true);

    // 4. All hosts see identical status counts and consistent accepted state
    const hostViews = await Promise.all(
      hostTokens.slice(0, 5).map((hostJwt) =>
        invokeHandler(hostDashboardHandler, {
          method: 'GET',
          headers: { authorization: `Bearer ${hostJwt}` },
        })
      )
    );
    for (const view of hostViews) {
      expect(view.status).toBe(200);
      const stats = (view.json as { stats: { acceptedRegistrations: number; pendingRegistrations: number } }).stats;
      expect(stats.acceptedRegistrations).toBe(31);
      expect(stats.pendingRegistrations).toBe(0);
    }
  });

  it('rejects expired sessions, invalid QR codes, already-accepted QR scans, and preserves safety on network disconnect', async () => {
    // Expired/invalid session rejected across protected endpoints
    const expiredVerify = await invokeHandler(verifyHandler, {
      method: 'GET',
      query: { token: 'ValidLengthToken0123456789abcdef' },
      headers: { authorization: 'Bearer expired-jwt-token' },
    });
    expect(expiredVerify.status).toBe(401);

    const expiredDash = await invokeHandler(hostDashboardHandler, {
      method: 'GET',
      headers: { authorization: 'Bearer expired-jwt-token' },
    });
    expect(expiredDash.status).toBe(401);

    // Invalid & malformed QR codes
    const malformed = await invokeHandler(verifyHandler, {
      method: 'GET',
      query: { token: 'bad' },
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(malformed.status).toBe(400);

    const unknown = await invokeHandler(verifyHandler, {
      method: 'GET',
      query: { token: 'UnknownValidFormatToken0123456789' },
      headers: { authorization: `Bearer ${hostTokens[0]}` },
    });
    expect(unknown.status).toBe(404);

    // Register, accept, then verify GET reports ALREADY ACCEPTED and recovery reports ACCEPTED
    const regRes = await invokeHandler(registerHandler, {
      method: 'POST',
      body: {
        name: 'Offline Check Student',
        rollNumber: '24OFF001',
        email: 'offline@nxgen.in',
        section: 'E',
        branch: 'ECE',
      },
    });
    const qrToken = (regRes.json as { qr: { token: string } }).qr.token;

    await invokeHandler(verifyHandler, {
      method: 'POST',
      query: { token: qrToken },
      headers: { authorization: `Bearer ${hostTokens[2]}` },
    });

    const alreadyGet = await invokeHandler(verifyHandler, {
      method: 'GET',
      query: { token: qrToken },
      headers: { authorization: `Bearer ${hostTokens[3]}` },
    });
    expect(alreadyGet.status).toBe(200);
    expect((alreadyGet.json as { message: string }).message).toBe(
      'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.'
    );

    const recoverAccepted = await invokeHandler(recoverHandler, {
      method: 'POST',
      body: { rollNumber: '24OFF001', email: 'offline@nxgen.in' },
    });
    expect(recoverAccepted.status).toBe(200);
    expect((recoverAccepted.json as { status: string }).status).toBe('ACCEPTED');

    // Client-side network disconnect & retry verification on apiRequest
    const originalFetch = globalThis.fetch;
    try {
      let getAttempts = 0;
      globalThis.fetch = vi.fn(async () => {
        getAttempts += 1;
        if (getAttempts === 1) {
          throw new TypeError('Failed to fetch (simulated temporary disconnect)');
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as unknown as typeof fetch;

      const recoveredGet = await apiRequest<{ ok: boolean }>('/api/health');
      expect(recoveredGet.ok).toBe(true);
      expect(getAttempts).toBe(2);

      // Failed POST must reject with error and never report false success
      globalThis.fetch = vi.fn(async () => {
        throw new TypeError('Network disconnected');
      }) as unknown as typeof fetch;

      await expect(
        apiRequest('/api/registrations/register', {
          method: 'POST',
          body: { name: 'Test' },
        })
      ).rejects.toThrow(/Network disconnected/);

      // Server 500 error must surface as ApiError with status
      globalThis.fetch = vi.fn(async () => {
        return new Response(JSON.stringify({ error: 'Database temporarily unavailable' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }) as unknown as typeof fetch;

      let caught: ApiError | null = null;
      try {
        await apiRequest('/api/registrations/register', { method: 'POST', body: {} });
      } catch (err) {
        caught = err as ApiError;
      }
      expect(caught?.status).toBe(500);
      expect(caught?.message).toBe('Database temporarily unavailable');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
