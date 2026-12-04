import type { VercelRequest, VercelResponse } from '@vercel/node';
import { BRANCHES, REGISTRATION_STATUSES, SECTIONS } from '../../shared/validation.js';
import { requireAuthenticatedHost } from '../_lib/auth.js';
import { requireMethod, sendError, sendJson } from '../_lib/http.js';

function getSingleQueryParam(val: string | string[] | undefined): string {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val) && val[0]) return val[0].trim();
  return '';
}

function sanitizeSearchFilter(raw: string): string {
  // Prevent breaking PostgREST .or() filter syntax with special delimiters
  return raw.replace(/[,()*%\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, ['GET'])) return;

  const auth = await requireAuthenticatedHost(req, res);
  if (!auth) return;

  const { host, supabase } = auth;

  const pageRaw = Number.parseInt(getSingleQueryParam(req.query?.page), 10);
  const pageSizeRaw = Number.parseInt(getSingleQueryParam(req.query?.pageSize), 10);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const pageSize =
    Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 ? Math.min(pageSizeRaw, 50) : 20;

  const search = sanitizeSearchFilter(getSingleQueryParam(req.query?.search));
  const branchParam = getSingleQueryParam(req.query?.branch);
  const sectionParam = getSingleQueryParam(req.query?.section);
  const statusParam = getSingleQueryParam(req.query?.status).toUpperCase();

  const branchFilter = (BRANCHES as readonly string[]).includes(branchParam) ? branchParam : '';
  const sectionFilter = (SECTIONS as readonly string[]).includes(sectionParam) ? sectionParam : '';
  const statusFilter = (REGISTRATION_STATUSES as readonly string[]).includes(statusParam)
    ? statusParam
    : '';

  const rangeFrom = (page - 1) * pageSize;
  const rangeTo = rangeFrom + pageSize - 1;

  // Build filtered paginated registration query
  let listQuery = supabase
    .from('registrations')
    .select('id, name, roll_number, email, section, branch, status, created_at, accepted_at, accepted_by', {
      count: 'exact',
    });

  if (branchFilter) listQuery = listQuery.eq('branch', branchFilter);
  if (sectionFilter) listQuery = listQuery.eq('section', sectionFilter);
  if (statusFilter) listQuery = listQuery.eq('status', statusFilter);
  if (search) {
    const normalizedRollSearch = search.replace(/\s+/g, '').toUpperCase();
    listQuery = listQuery.or(
      `name.ilike.%${search}%,roll_number.ilike.%${normalizedRollSearch}%`
    );
  }

  listQuery = listQuery.order('created_at', { ascending: false }).range(rangeFrom, rangeTo);

  const [
    totalRes,
    pendingRes,
    acceptedRes,
    activeHostsRes,
    listRes,
    recentLogsRes,
    hostsListRes,
  ] = await Promise.all([
    supabase.from('registrations').select('id', { count: 'exact', head: true }),
    supabase
      .from('registrations')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'PENDING'),
    supabase
      .from('registrations')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'ACCEPTED'),
    supabase
      .from('host_profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'host')
      .eq('is_active', true),
    listQuery,
    supabase
      .from('acceptance_logs')
      .select('id, registration_id, host_id, host_email, accepted_at')
      .order('accepted_at', { ascending: false })
      .limit(15),
    supabase.from('host_profiles').select('id, email'),
  ]);

  if (
    totalRes.error ||
    pendingRes.error ||
    acceptedRes.error ||
    activeHostsRes.error ||
    listRes.error ||
    recentLogsRes.error
  ) {
    sendError(res, 500, 'Failed to load dashboard metrics from database.', 'DASHBOARD_QUERY_FAILED');
    return;
  }

  const hostEmailById = new Map<string, string>();
  for (const hp of hostsListRes.data ?? []) {
    hostEmailById.set(hp.id, hp.email);
  }

  // Enrich recent acceptance activity with student name/roll without N+1 queries
  const recentLogs = recentLogsRes.data ?? [];
  const regIds = [...new Set(recentLogs.map((l) => l.registration_id))];
  const regById = new Map<
    string,
    { name: string; roll_number: string; branch: string; section: string }
  >();

  if (regIds.length > 0) {
    const { data: logRegs } = await supabase
      .from('registrations')
      .select('id, name, roll_number, branch, section')
      .in('id', regIds);
    for (const r of logRegs ?? []) {
      regById.set(r.id, r);
    }
  }

  const totalItems = listRes.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  sendJson(res, 200, {
    currentHost: {
      id: host.id,
      email: host.email,
      fullName: host.full_name,
      role: host.role,
    },
    stats: {
      totalRegistrations: totalRes.count ?? 0,
      pendingRegistrations: pendingRes.count ?? 0,
      acceptedRegistrations: acceptedRes.count ?? 0,
      activeHosts: activeHostsRes.count ?? 0,
    },
    registrations: (listRes.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      rollNumber: row.roll_number,
      email: row.email,
      section: row.section,
      branch: row.branch,
      status: row.status,
      createdAt: row.created_at,
      acceptedAt: row.accepted_at,
      acceptedByEmail: row.accepted_by ? (hostEmailById.get(row.accepted_by) ?? null) : null,
    })),
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages,
    },
    recentAcceptances: recentLogs.map((log) => {
      const student = regById.get(log.registration_id);
      return {
        id: log.id,
        registrationId: log.registration_id,
        hostEmail: log.host_email,
        acceptedAt: log.accepted_at,
        studentName: student?.name ?? 'Unknown Student',
        rollNumber: student?.roll_number ?? '—',
        branch: student?.branch ?? '—',
        section: student?.section ?? '—',
      };
    }),
  });
}
