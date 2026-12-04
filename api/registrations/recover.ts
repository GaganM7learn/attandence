import type { VercelRequest, VercelResponse } from '@vercel/node';
import QRCode from 'qrcode';
import { recoveryInputSchema } from '../../shared/validation.js';
import { generateQrToken, hashQrToken, safeCompareHex } from '../_lib/crypto.js';
import { getServerConfig } from '../_lib/env.js';
import { parseJsonBody, requireMethod, sendError, sendJson } from '../_lib/http.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { createServiceSupabaseClient } from '../_lib/supabase.js';

async function generateQrPngDataUrl(verifyUrl: string): Promise<string> {
  return QRCode.toDataURL(verifyUrl, {
    errorCorrectionLevel: 'M',
    type: 'image/png',
    width: 360,
    margin: 3,
    color: {
      dark: '#0d1117',
      light: '#ffffff',
    },
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, ['POST'])) return;

  try {
    const rawBody = await parseJsonBody(req);
    if (rawBody === null) {
      sendError(res, 400, 'Invalid JSON request payload.', 'INVALID_JSON');
      return;
    }

    const parsed = recoveryInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      sendError(
        res,
        400,
        'Enter both your Roll Number and the Email Address used during registration.',
        'VALIDATION_ERROR',
        flat
      );
      return;
    }

    const { rollNumber, email, localToken } = parsed.data;

    const allowed = await enforceRateLimit(req, res, {
      namespace: 'student_recover',
      identifier: rollNumber,
      maxHits: 12,
      windowSeconds: 900,
    });
    if (!allowed) return;

    const config = getServerConfig(req);
    const supabase = createServiceSupabaseClient(req);

    const { data: existing, error: lookupError } = await supabase
      .from('registrations')
      .select('id, name, roll_number, email, section, branch, qr_token_hash, status, created_at, accepted_at')
      .eq('roll_number', rollNumber)
      .eq('email', email)
      .maybeSingle();

    if (lookupError) {
      sendError(res, 500, 'Unable to verify registration details right now.', 'DB_LOOKUP_FAILED');
      return;
    }

    if (!existing) {
      sendError(
        res,
        404,
        'No matching registration was found for that Roll Number and Email Address.',
        'RECOVERY_NOT_FOUND'
      );
      return;
    }

    if (existing.status === 'ACCEPTED') {
      sendJson(res, 200, {
        status: 'ACCEPTED',
        rotated: false,
        registration: {
          id: existing.id,
          name: existing.name,
          rollNumber: existing.roll_number,
          email: existing.email,
          section: existing.section,
          branch: existing.branch,
          status: existing.status,
          createdAt: existing.created_at,
          acceptedAt: existing.accepted_at,
        },
        qr: null,
        message: 'Your registration has already been verified and accepted by an NxGen host.',
      });
      return;
    }

    // If caller still holds the exact original token from the same device,
    // verify its hash and return the QR without invalidating any downloaded PNG.
    if (localToken && safeCompareHex(hashQrToken(localToken), existing.qr_token_hash)) {
      const verifyUrl = `${config.publicUserUrl}/verify/${localToken}`;
      const qrDataUrl = await generateQrPngDataUrl(verifyUrl);
      sendJson(res, 200, {
        status: 'PENDING',
        rotated: false,
        registration: {
          id: existing.id,
          name: existing.name,
          rollNumber: existing.roll_number,
          email: existing.email,
          section: existing.section,
          branch: existing.branch,
          status: existing.status,
          createdAt: existing.created_at,
          acceptedAt: null,
        },
        qr: {
          token: localToken,
          verifyUrl,
          dataUrl: qrDataUrl,
        },
        message:
          'Registration pass retrieved. Please show this QR code to an authorized NxGen host for verification.',
      });
      return;
    }

    // Cross-device recovery: issue a fresh cryptographically random token and store only its hash.
    const freshToken = generateQrToken();
    const freshHash = hashQrToken(freshToken);

    const { data: updated, error: updateError } = await supabase
      .from('registrations')
      .update({ qr_token_hash: freshHash })
      .eq('id', existing.id)
      .eq('status', 'PENDING')
      .select('id, name, roll_number, email, section, branch, status, created_at, accepted_at')
      .maybeSingle();

    if (updateError) {
      sendError(res, 500, 'Failed to issue a replacement QR pass.', 'RECOVERY_ROTATE_FAILED');
      return;
    }

    // Handle rare race if accepted while recovery ran
    if (!updated) {
      const { data: recheck } = await supabase
        .from('registrations')
        .select('id, name, roll_number, email, section, branch, status, created_at, accepted_at')
        .eq('id', existing.id)
        .maybeSingle();

      sendJson(res, 200, {
        status: recheck?.status ?? 'ACCEPTED',
        rotated: false,
        registration: {
          id: existing.id,
          name: existing.name,
          rollNumber: existing.roll_number,
          email: existing.email,
          section: existing.section,
          branch: existing.branch,
          status: recheck?.status ?? 'ACCEPTED',
          createdAt: existing.created_at,
          acceptedAt: recheck?.accepted_at ?? null,
        },
        qr: null,
        message: 'Your registration has already been verified and accepted by an NxGen host.',
      });
      return;
    }

    const verifyUrl = `${config.publicUserUrl}/verify/${freshToken}`;
    const qrDataUrl = await generateQrPngDataUrl(verifyUrl);

    sendJson(res, 200, {
      status: 'PENDING',
      rotated: true,
      registration: {
        id: updated.id,
        name: updated.name,
        rollNumber: updated.roll_number,
        email: updated.email,
        section: updated.section,
        branch: updated.branch,
        status: updated.status,
        createdAt: updated.created_at,
        acceptedAt: null,
      },
      qr: {
        token: freshToken,
        verifyUrl,
        dataUrl: qrDataUrl,
      },
      message:
        'A fresh QR code has been issued for security (any older QR copy has been deactivated). Show this QR code to an authorized NxGen host.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    sendError(res, 500, message, 'RECOVER_ERROR');
  }
}
