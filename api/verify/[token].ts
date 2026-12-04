import type { VercelRequest, VercelResponse } from '@vercel/node';
import { verifyTokenSchema } from '../../shared/validation.js';
import { requireAuthenticatedHost } from '../_lib/auth.js';
import { hashQrToken } from '../_lib/crypto.js';
import { requireMethod, sendError, sendJson } from '../_lib/http.js';

function extractToken(req: VercelRequest): string {
  const param = req.query?.token;
  if (typeof param === 'string' && param.trim()) {
    return param.trim();
  }
  if (Array.isArray(param) && param[0]) {
    return param[0].trim();
  }
  const urlPath = (req.url || '').split('?')[0];
  const segments = urlPath.split('/').filter(Boolean);
  return segments[segments.length - 1] || '';
}

function mapRegistrationRow(
  row: {
    id: string;
    name: string;
    roll_number: string;
    email: string;
    section: string;
    branch: string;
    status: string;
    created_at: string;
    accepted_at: string | null;
    accepted_by: string | null;
  },
  acceptedByEmail: string | null
) {
  return {
    id: row.id,
    name: row.name,
    rollNumber: row.roll_number,
    email: row.email,
    section: row.section,
    branch: row.branch,
    status: row.status,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    acceptedBy: row.accepted_by,
    acceptedByEmail,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = requireMethod(req, res, ['GET', 'POST']);
  if (!method) return;

  const auth = await requireAuthenticatedHost(req, res);
  if (!auth) return;

  const rawToken = extractToken(req);
  const parsed = verifyTokenSchema.safeParse({ token: rawToken });
  if (!parsed.success) {
    sendError(res, 400, 'Invalid or malformed QR verification token.', 'INVALID_TOKEN');
    return;
  }

  const tokenHash = hashQrToken(parsed.data.token);
  const { supabase, host } = auth;

  if (method === 'GET') {
    const { data: reg, error } = await supabase
      .from('registrations')
      .select('id, name, roll_number, email, section, branch, status, created_at, accepted_at, accepted_by')
      .eq('qr_token_hash', tokenHash)
      .maybeSingle();

    if (error) {
      sendError(res, 500, 'Failed to verify QR token against database.', 'VERIFY_LOOKUP_FAILED');
      return;
    }

    if (!reg) {
      sendError(
        res,
        404,
        'No registration found for this QR code. It may be invalid or superseded by a recovered QR.',
        'QR_NOT_FOUND'
      );
      return;
    }

    let acceptedByEmail: string | null = null;
    if (reg.accepted_by) {
      const { data: acceptor } = await supabase
        .from('host_profiles')
        .select('email')
        .eq('id', reg.accepted_by)
        .maybeSingle();
      acceptedByEmail = acceptor?.email ?? null;
    }

    sendJson(res, 200, {
      registration: mapRegistrationRow(reg, acceptedByEmail),
      message:
        reg.status === 'ACCEPTED'
          ? 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.'
          : 'Pending student registration verified.',
    });
    return;
  }

  // POST: Atomic PostgreSQL RPC acceptance
  const { data: rpcResult, error: rpcError } = await supabase.rpc('accept_registration_atomic', {
    p_token_hash: tokenHash,
    p_host_id: host.id,
  });

  if (rpcError || !rpcResult || typeof rpcResult !== 'object') {
    sendError(res, 500, 'Failed to process atomic registration acceptance.', 'ACCEPT_RPC_FAILED');
    return;
  }

  const result = rpcResult as {
    outcome: string;
    message: string;
    registration?: {
      id: string;
      name: string;
      roll_number: string;
      email: string;
      section: string;
      branch: string;
      status: string;
      created_at: string;
      accepted_at: string | null;
      accepted_by: string | null;
      accepted_by_email: string | null;
    };
  };

  if (result.outcome === 'ACCEPTED' && result.registration) {
    sendJson(res, 200, {
      outcome: 'ACCEPTED',
      message: result.message,
      registration: mapRegistrationRow(result.registration, result.registration.accepted_by_email),
    });
    return;
  }

  if (result.outcome === 'ALREADY_ACCEPTED' && result.registration) {
    sendJson(res, 409, {
      outcome: 'ALREADY_ACCEPTED',
      message: 'THIS REGISTRATION HAS ALREADY BEEN ACCEPTED.',
      registration: mapRegistrationRow(result.registration, result.registration.accepted_by_email),
    });
    return;
  }

  if (result.outcome === 'NOT_FOUND') {
    sendError(res, 404, result.message || 'Invalid QR verification token.', 'QR_NOT_FOUND');
    return;
  }

  if (result.outcome === 'PASSWORD_CHANGE_REQUIRED') {
    sendError(res, 403, result.message, 'PASSWORD_CHANGE_REQUIRED');
    return;
  }

  sendError(res, 403, result.message || 'Unauthorized host operation.', 'FORBIDDEN');
}
