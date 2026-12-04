import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { requireAuthenticatedHost } from '../_lib/auth.js';
import { parseJsonBody, requireMethod, sendError, sendJson } from '../_lib/http.js';

const updateHostSchema = z.object({
  hostId: z.string().uuid('Invalid host ID.'),
  isActive: z.boolean(),
});

function getSingleParam(val: string | string[] | undefined): string {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val) && val[0]) return val[0].trim();
  return '';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = requireMethod(req, res, ['GET', 'PATCH']);
  if (!method) return;

  const auth = await requireAuthenticatedHost(req, res, { requiredRole: 'admin' });
  if (!auth) return;

  const { host: adminHost, supabase } = auth;

  if (method === 'GET') {
    const logsPageRaw = Number.parseInt(getSingleParam(req.query?.logsPage), 10);
    const logsPageSizeRaw = Number.parseInt(getSingleParam(req.query?.logsPageSize), 10);
    const logsPage = Number.isFinite(logsPageRaw) && logsPageRaw >= 1 ? logsPageRaw : 1;
    const logsPageSize =
      Number.isFinite(logsPageSizeRaw) && logsPageSizeRaw >= 1
        ? Math.min(logsPageSizeRaw, 50)
        : 20;

    const logsFrom = (logsPage - 1) * logsPageSize;
    const logsTo = logsFrom + logsPageSize - 1;

    const [hostsRes, logsRes] = await Promise.all([
      supabase
        .from('host_profiles')
        .select('id, email, full_name, role, is_active, must_change_password, last_login_at, created_at')
        .order('role', { ascending: true })
        .order('email', { ascending: true }),
      supabase
        .from('acceptance_logs')
        .select('id, registration_id, host_id, host_email, action, accepted_at', {
          count: 'exact',
        })
        .order('accepted_at', { ascending: false })
        .range(logsFrom, logsTo),
    ]);

    if (hostsRes.error || logsRes.error) {
      sendError(res, 500, 'Failed to fetch host management records.', 'ADMIN_HOSTS_QUERY_FAILED');
      return;
    }

    const hostList = hostsRes.data ?? [];

    // Compute per-host accepted counts using indexed head counts
    const acceptCounts = await Promise.all(
      hostList.map(async (hp) => {
        const { count } = await supabase
          .from('acceptance_logs')
          .select('id', { count: 'exact', head: true })
          .eq('host_id', hp.id);
        return [hp.id, count ?? 0] as const;
      })
    );
    const countMap = new Map<string, number>(acceptCounts);

    const logs = logsRes.data ?? [];
    const regIds = [...new Set(logs.map((l) => l.registration_id))];
    const regMap = new Map<
      string,
      { name: string; roll_number: string; branch: string; section: string }
    >();
    if (regIds.length > 0) {
      const { data: regRows } = await supabase
        .from('registrations')
        .select('id, name, roll_number, branch, section')
        .in('id', regIds);
      for (const r of regRows ?? []) {
        regMap.set(r.id, r);
      }
    }

    const totalLogs = logsRes.count ?? 0;

    sendJson(res, 200, {
      hosts: hostList.map((hp) => ({
        id: hp.id,
        email: hp.email,
        fullName: hp.full_name,
        role: hp.role,
        isActive: hp.is_active,
        mustChangePassword: hp.must_change_password,
        lastLoginAt: hp.last_login_at,
        createdAt: hp.created_at,
        acceptedCount: countMap.get(hp.id) ?? 0,
      })),
      acceptanceHistory: {
        items: logs.map((log) => {
          const student = regMap.get(log.registration_id);
          return {
            id: log.id,
            registrationId: log.registration_id,
            hostEmail: log.host_email,
            action: log.action,
            acceptedAt: log.accepted_at,
            studentName: student?.name ?? 'Unknown Student',
            rollNumber: student?.roll_number ?? '—',
            branch: student?.branch ?? '—',
            section: student?.section ?? '—',
          };
        }),
        pagination: {
          page: logsPage,
          pageSize: logsPageSize,
          totalItems: totalLogs,
          totalPages: Math.max(1, Math.ceil(totalLogs / logsPageSize)),
        },
      },
    });
    return;
  }

  // PATCH: Enable / disable individual host account (never admins or self)
  const rawBody = await parseJsonBody(req);
  if (rawBody === null) {
    sendError(res, 400, 'Invalid JSON request payload.', 'INVALID_JSON');
    return;
  }

  const parsed = updateHostSchema.safeParse(rawBody);
  if (!parsed.success) {
    sendError(res, 400, 'Invalid host update payload.', 'VALIDATION_ERROR');
    return;
  }

  const { hostId, isActive } = parsed.data;

  if (hostId === adminHost.id) {
    sendError(res, 400, 'Administrators cannot disable their own account.', 'SELF_DISABLE_BLOCKED');
    return;
  }

  const { data: target, error: lookupError } = await supabase
    .from('host_profiles')
    .select('id, email, role, is_active')
    .eq('id', hostId)
    .maybeSingle();

  if (lookupError || !target) {
    sendError(res, 404, 'Host account not found.', 'HOST_NOT_FOUND');
    return;
  }

  if (target.role !== 'host') {
    sendError(
      res,
      403,
      'Administrator accounts cannot be toggled from host management.',
      'CANNOT_MODIFY_ADMIN'
    );
    return;
  }

  const { data: updated, error: updateError } = await supabase
    .from('host_profiles')
    .update({ is_active: isActive })
    .eq('id', hostId)
    .select('id, email, full_name, role, is_active, must_change_password, last_login_at, created_at')
    .single();

  if (updateError || !updated) {
    sendError(res, 500, 'Failed to update host account status.', 'HOST_UPDATE_FAILED');
    return;
  }

  sendJson(res, 200, {
    host: {
      id: updated.id,
      email: updated.email,
      fullName: updated.full_name,
      role: updated.role,
      isActive: updated.is_active,
      mustChangePassword: updated.must_change_password,
      lastLoginAt: updated.last_login_at,
      createdAt: updated.created_at,
    },
    message: `Host ${updated.email} has been ${isActive ? 'enabled' : 'disabled'}.`,
  });
}
