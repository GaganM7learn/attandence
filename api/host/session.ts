import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAuthenticatedHost } from '../_lib/auth.js';
import { requireMethod, sendJson } from '../_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, ['GET'])) return;

  const auth = await requireAuthenticatedHost(req, res, {
    allowPasswordChangePending: true,
  });
  if (!auth) return;

  const { host, supabase } = auth;
  const nowIso = new Date().toISOString();

  // Best-effort last_login_at audit stamp
  await supabase.from('host_profiles').update({ last_login_at: nowIso }).eq('id', host.id);

  sendJson(res, 200, {
    host: {
      id: host.id,
      email: host.email,
      fullName: host.full_name,
      role: host.role,
      isActive: host.is_active,
      mustChangePassword: host.must_change_password,
      lastLoginAt: nowIso,
    },
  });
}
