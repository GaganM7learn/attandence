import type { VercelRequest, VercelResponse } from '@vercel/node';
import { changePasswordSchema } from '../../shared/validation.js';
import { requireAuthenticatedHost } from '../_lib/auth.js';
import { parseJsonBody, requireMethod, sendError, sendJson } from '../_lib/http.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { createAnonAuthSupabaseClient } from '../_lib/supabase.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, ['POST'])) return;

  const auth = await requireAuthenticatedHost(req, res, {
    allowPasswordChangePending: true,
  });
  if (!auth) return;

  const allowed = await enforceRateLimit(req, res, {
    namespace: 'host_change_password',
    identifier: auth.host.id,
    maxHits: 10,
    windowSeconds: 900,
  });
  if (!allowed) return;

  const rawBody = await parseJsonBody(req);
  if (rawBody === null) {
    sendError(res, 400, 'Invalid JSON request payload.', 'INVALID_JSON');
    return;
  }

  const parsed = changePasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    const flat = parsed.error.flatten().fieldErrors;
    sendError(
      res,
      400,
      'Password does not meet security requirements.',
      'VALIDATION_ERROR',
      flat
    );
    return;
  }

  const { currentPassword, newPassword } = parsed.data;
  const { host, supabase } = auth;

  // Verify current password independently before changing password
  const anonClient = createAnonAuthSupabaseClient(req);
  const { error: verifyPwdError } = await anonClient.auth.signInWithPassword({
    email: host.email,
    password: currentPassword,
  });

  if (verifyPwdError) {
    sendError(res, 400, 'Current password is incorrect.', 'INVALID_CURRENT_PASSWORD');
    return;
  }

  const { error: updateAuthError } = await supabase.auth.admin.updateUserById(host.id, {
    password: newPassword,
  });

  if (updateAuthError) {
    sendError(res, 500, 'Failed to update host password.', 'PASSWORD_UPDATE_FAILED');
    return;
  }

  const { error: profileUpdateError } = await supabase
    .from('host_profiles')
    .update({ must_change_password: false })
    .eq('id', host.id);

  if (profileUpdateError) {
    sendError(res, 500, 'Password changed, but failed to update host profile state.', 'PROFILE_UPDATE_FAILED');
    return;
  }

  sendJson(res, 200, {
    ok: true,
    mustChangePassword: false,
    message: 'Your password has been updated. Host dashboard access is now unlocked.',
  });
}
