import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { normalizeEmail, normalizeFullName, normalizeRollNumber } from '../../shared/validation';

export interface MockAuthUser {
  id: string;
  email: string;
  password: string;
}

export interface MockRegistrationRow {
  id: string;
  name: string;
  roll_number: string;
  email: string;
  section: string;
  branch: string;
  qr_token_hash: string;
  status: 'PENDING' | 'ACCEPTED';
  created_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
}

export interface MockHostProfileRow {
  id: string;
  email: string;
  full_name: string;
  role: 'host' | 'admin';
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface MockAcceptanceLogRow {
  id: string;
  registration_id: string;
  host_id: string;
  host_email: string;
  action: 'ACCEPTED';
  accepted_at: string;
}

export class InMemorySupabaseDatabase {
  usersByToken = new Map<string, MockAuthUser>();
  usersById = new Map<string, MockAuthUser>();
  usersByEmail = new Map<string, MockAuthUser>();
  hostProfiles: MockHostProfileRow[] = [];
  registrations: MockRegistrationRow[] = [];
  acceptanceLogs: MockAcceptanceLogRow[] = [];
  rateLimits = new Map<string, { windowStartMs: number; hitCount: number }>();

  seedHost(opts: {
    id?: string;
    email: string;
    fullName: string;
    role: 'host' | 'admin';
    password?: string;
    isActive?: boolean;
    mustChangePassword?: boolean;
  }): { user: MockAuthUser; token: string; profile: MockHostProfileRow } {
    const id = opts.id || crypto.randomUUID();
    const email = opts.email.toLowerCase();
    const token = `jwt-${email}-${crypto.randomBytes(6).toString('hex')}`;
    const user: MockAuthUser = {
      id,
      email,
      password: opts.password || 'TempPass#1234',
    };
    const profile: MockHostProfileRow = {
      id,
      email,
      full_name: opts.fullName,
      role: opts.role,
      is_active: opts.isActive ?? true,
      must_change_password: opts.mustChangePassword ?? false,
      last_login_at: null,
      created_at: new Date().toISOString(),
    };

    this.usersByToken.set(token, user);
    this.usersById.set(id, user);
    this.usersByEmail.set(email, user);
    this.hostProfiles.push(profile);
    return { user, token, profile };
  }

  createSupabaseClient() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;

    return {
      auth: {
        async getUser(jwt: string) {
          const found = db.usersByToken.get(jwt);
          if (!found) {
            return { data: { user: null }, error: { message: 'Invalid JWT' } };
          }
          return { data: { user: { id: found.id, email: found.email } }, error: null };
        },
        async signInWithPassword({ email, password }: { email: string; password: string }) {
          const found = db.usersByEmail.get(email.toLowerCase());
          if (!found || found.password !== password) {
            return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
          }
          return {
            data: { user: { id: found.id, email: found.email }, session: { access_token: 'ok' } },
            error: null,
          };
        },
        admin: {
          async updateUserById(id: string, attrs: { password?: string }) {
            const found = db.usersById.get(id);
            if (!found) return { data: { user: null }, error: { message: 'User not found' } };
            if (attrs.password) found.password = attrs.password;
            return { data: { user: found }, error: null };
          },
        },
      },

      async rpc(fnName: string, params: Record<string, unknown>) {
        if (fnName === 'check_rate_limit') {
          const key = String(params.p_rate_key);
          const maxHits = Number(params.p_max_hits);
          const windowSec = Number(params.p_window_seconds);
          const now = Date.now();
          const current = db.rateLimits.get(key);
          if (!current || now - current.windowStartMs > windowSec * 1000) {
            db.rateLimits.set(key, { windowStartMs: now, hitCount: 1 });
            return { data: { allowed: true, count: 1 }, error: null };
          }
          current.hitCount += 1;
          return { data: { allowed: current.hitCount <= maxHits, count: current.hitCount }, error: null };
        }

        if (fnName === 'accept_registration_atomic') {
          const tokenHash = String(params.p_token_hash);
          const hostId = String(params.p_host_id);
          const host = db.hostProfiles.find((h) => h.id === hostId);
          if (!host || !host.is_active) {
            return { data: { outcome: 'FORBIDDEN', message: 'Host disabled or unauthorized.' }, error: null };
          }
          if (host.must_change_password) {
            return {
              data: {
                outcome: 'PASSWORD_CHANGE_REQUIRED',
                message: 'Password change required before accepting registrations.',
              },
              error: null,
            };
          }

          const reg = db.registrations.find((r) => r.qr_token_hash === tokenHash);
          if (!reg) {
            return { data: { outcome: 'NOT_FOUND', message: 'Invalid QR verification token.' }, error: null };
          }

          // Simulate PostgreSQL atomic conditional update: only first caller sees PENDING
          if (reg.status === 'PENDING') {
            const nowIso = new Date().toISOString();
            reg.status = 'ACCEPTED';
            reg.accepted_at = nowIso;
            reg.accepted_by = host.id;
            db.acceptanceLogs.push({
              id: crypto.randomUUID(),
              registration_id: reg.id,
              host_id: host.id,
              host_email: host.email,
              action: 'ACCEPTED',
              accepted_at: nowIso,
            });
            return {
              data: {
                outcome: 'ACCEPTED',
                message: 'Registration accepted successfully.',
                registration: { ...reg, accepted_by_email: host.email },
              },
              error: null,
            };
          }

          const acceptor = db.hostProfiles.find((h) => h.id === reg.accepted_by);
          return {
            data: {
              outcome: 'ALREADY_ACCEPTED',
              message: 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
              registration: { ...reg, accepted_by_email: acceptor?.email ?? null },
            },
            error: null,
          };
        }

        return { data: null, error: { message: `Unknown RPC ${fnName}` } };
      },

      from(table: string) {
        const getRows = (): Record<string, unknown>[] => {
          if (table === 'registrations') return db.registrations as unknown as Record<string, unknown>[];
          if (table === 'host_profiles') return db.hostProfiles as unknown as Record<string, unknown>[];
          if (table === 'acceptance_logs') return db.acceptanceLogs as unknown as Record<string, unknown>[];
          throw new Error(`Unknown table ${table}`);
        };

        const filters: Array<(row: Record<string, unknown>) => boolean> = [];
        const sorts: Array<{ col: string; asc: boolean }> = [];
        let rangeWindow: { from: number; to: number } | null = null;
        let maxLimit: number | null = null;
        let headOnly = false;
        let wantCount = false;

        let pendingOp: 'select' | 'insert' | 'update' = 'select';
        let opPayload: Record<string, unknown> | null = null;

        const applyQuery = () => {
          let rows = getRows().filter((row) => filters.every((fn) => fn(row)));
          for (let i = sorts.length - 1; i >= 0; i--) {
            const { col, asc } = sorts[i];
            rows = [...rows].sort((a, b) => {
              const av = String(a[col] ?? '');
              const bv = String(b[col] ?? '');
              return asc ? av.localeCompare(bv) : bv.localeCompare(av);
            });
          }
          const totalCount = rows.length;
          if (rangeWindow) {
            rows = rows.slice(rangeWindow.from, rangeWindow.to + 1);
          } else if (maxLimit !== null) {
            rows = rows.slice(0, maxLimit);
          }
          return { rows, count: wantCount ? totalCount : null };
        };

        const execOp = () => {
          if (pendingOp === 'insert' && table === 'registrations' && opPayload) {
            const normRoll = normalizeRollNumber(String(opPayload.roll_number));
            const normEmail = normalizeEmail(String(opPayload.email));
            const normName = normalizeFullName(String(opPayload.name));
            const dup = db.registrations.some((r) => r.roll_number === normRoll);
            if (dup) {
              return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
            }
            const created: MockRegistrationRow = {
              id: crypto.randomUUID(),
              name: normName,
              roll_number: normRoll,
              email: normEmail,
              section: String(opPayload.section),
              branch: String(opPayload.branch),
              qr_token_hash: String(opPayload.qr_token_hash),
              status: 'PENDING',
              created_at: new Date().toISOString(),
              accepted_at: null,
              accepted_by: null,
            };
            db.registrations.push(created);
            return { data: [created], error: null };
          }

          if (pendingOp === 'update' && opPayload) {
            const matching = getRows().filter((row) => filters.every((fn) => fn(row)));
            for (const row of matching) {
              Object.assign(row, opPayload);
            }
            return { data: matching, error: null };
          }

          const { rows, count } = applyQuery();
          return { data: headOnly ? null : rows.map((r) => ({ ...r })), count, error: null };
        };

        const builder = {
          select(_cols?: string, opts?: { count?: 'exact'; head?: boolean }) {
            if (opts?.count === 'exact') wantCount = true;
            if (opts?.head) headOnly = true;
            return builder;
          },
          insert(payload: Record<string, unknown>) {
            pendingOp = 'insert';
            opPayload = payload;
            return builder;
          },
          update(payload: Record<string, unknown>) {
            pendingOp = 'update';
            opPayload = payload;
            return builder;
          },
          eq(col: string, val: unknown) {
            filters.push((row) => row[col] === val);
            return builder;
          },
          in(col: string, vals: unknown[]) {
            filters.push((row) => vals.includes(row[col]));
            return builder;
          },
          or(expr: string) {
            // Supports `name.ilike.%q%,roll_number.ilike.%Q%`
            const clauses = expr.split(',').map((part) => {
              const [col, op, rawPattern] = part.split('.');
              const needle = rawPattern.replace(/%/g, '').toLowerCase();
              return { col, op, needle };
            });
            filters.push((row) =>
              clauses.some((c) => String(row[c.col] ?? '').toLowerCase().includes(c.needle))
            );
            return builder;
          },
          order(col: string, opts?: { ascending?: boolean }) {
            sorts.push({ col, asc: opts?.ascending ?? true });
            return builder;
          },
          range(from: number, to: number) {
            rangeWindow = { from, to };
            return builder;
          },
          limit(n: number) {
            maxLimit = n;
            return builder;
          },
          async single() {
            const res = execOp();
            if (res.error) return { data: null, error: res.error };
            const first = Array.isArray(res.data) ? res.data[0] : null;
            if (!first) return { data: null, error: { message: 'Row not found' } };
            return { data: { ...first }, error: null };
          },
          async maybeSingle() {
            const res = execOp();
            if (res.error) return { data: null, error: res.error };
            const first = Array.isArray(res.data) ? res.data[0] ?? null : null;
            return { data: first ? { ...first } : null, error: null };
          },
          then(resolve: (value: unknown) => void) {
            resolve(execOp());
          },
        };

        return builder;
      },
    };
  }
}

export async function invokeHandler(
  handler: (req: VercelRequest, res: VercelResponse) => Promise<void>,
  opts: {
    method?: string;
    url?: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{
  status: number;
  headers: Record<string, string>;
  json: unknown;
  buffer: Buffer | null;
}> {
  const headersOut: Record<string, string> = {};
  let statusCode = 200;
  let jsonBody: unknown = null;
  let rawBuffer: Buffer | null = null;

  const req = {
    method: opts.method || 'GET',
    url: opts.url || '/api/test',
    query: opts.query || {},
    headers: {
      host: 'localhost:5173',
      'x-forwarded-for': '203.0.113.10',
      ...(opts.headers || {}),
    },
    body: opts.body,
    socket: { remoteAddress: '203.0.113.10' },
  } as unknown as IncomingMessage & VercelRequest;

  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | string[]) {
      headersOut[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
      return res;
    },
    json(payload: unknown) {
      jsonBody = payload;
      return res;
    },
    send(payload: Buffer | string) {
      rawBuffer = typeof payload === 'string' ? Buffer.from(payload) : payload;
      return res;
    },
  } as unknown as ServerResponse & VercelResponse;

  await handler(req, res);
  return { status: statusCode, headers: headersOut, json: jsonBody, buffer: rawBuffer };
}
