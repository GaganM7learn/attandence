import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { HostRole } from '../../shared/validation.js';
import { sendError } from './http.js';
import { createServiceSupabaseClient, type AdminSupabaseClient } from './supabase.js';

export interface AuthenticatedHost {
  id: string;
  email: string;
  full_name: string;
  role: HostRole;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AuthContext {
  host: AuthenticatedHost;
  supabase: AdminSupabaseClient;
}

export interface RequireAuthOptions {
  allowPasswordChangePending?: boolean;
  requiredRole?: HostRole;
}

function extractBearerToken(req: VercelRequest): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function requireAuthenticatedHost(
  req: VercelRequest,
  res: VercelResponse,
  options: RequireAuthOptions = {}
): Promise<AuthContext | null> {
  const token = extractBearerToken(req);
  if (!token) {
    sendError(res, 401, 'Authentication required. Please sign in as an authorized NxGen host.', 'UNAUTHORIZED');
    return null;
  }

  const supabase = createServiceSupabaseClient(req);
  const { data: userData, error: userError } = await supabase.auth.getUser(token);

  if (userError || !userData?.user) {
    sendError(res, 401, 'Your session has expired or is invalid. Please sign in again.', 'INVALID_SESSION');
    return null;
  }

  const { data: profile, error: profileError } = await supabase
    .from('host_profiles')
    .select('id, email, full_name, role, is_active, must_change_password, last_login_at, created_at')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profileError) {
    sendError(res, 500, 'Failed to verify host authorization.', 'AUTH_LOOKUP_FAILED');
    return null;
  }

  if (!profile) {
    sendError(
      res,
      403,
      'Access denied. This account is not registered as an authorized NxGen host.',
      'NOT_A_HOST'
    );
    return null;
  }

  if (!profile.is_active) {
    sendError(
      res,
      403,
      'This host account has been disabled by an administrator.',
      'HOST_DISABLED'
    );
    return null;
  }

  if (!options.allowPasswordChangePending && profile.must_change_password) {
    sendError(
      res,
      403,
      'Password update required. Please change your temporary password before proceeding.',
      'PASSWORD_CHANGE_REQUIRED'
    );
    return null;
  }

  if (options.requiredRole && profile.role !== options.requiredRole) {
    sendError(
      res,
      403,
      'Administrator privileges are required for this action.',
      'ADMIN_REQUIRED'
    );
    return null;
  }

  return {
    host: profile as AuthenticatedHost,
    supabase,
  };
}
