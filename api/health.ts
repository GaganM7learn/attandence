import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getServerConfig } from './_lib/env.js';
import { requireMethod, sendError, sendJson } from './_lib/http.js';
import { createServiceSupabaseClient } from './_lib/supabase.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, ['GET'])) return;

  try {
    const config = getServerConfig(req);
    const supabase = createServiceSupabaseClient(req);
    const { error } = await supabase
      .from('host_profiles')
      .select('id', { count: 'exact', head: true });

    if (error) {
      sendError(res, 503, `Database connectivity error: ${error.message}`, 'DB_UNAVAILABLE');
      return;
    }

    sendJson(res, 200, {
      ok: true,
      service: 'nxgen-api',
      database: 'connected',
      publicUrlConfigured: Boolean(config.publicUserUrl),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Server configuration error.';
    sendError(res, 500, message, 'CONFIG_ERROR');
  }
}
