import type { VercelRequest, VercelResponse } from '@vercel/node';
import QRCode from 'qrcode';
import { registrationInputSchema } from '../../shared/validation.js';
import { generateQrToken, hashQrToken } from '../_lib/crypto.js';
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
    const allowed = await enforceRateLimit(req, res, {
      namespace: 'student_register',
      maxHits: 40,
      windowSeconds: 60,
    });
    if (!allowed) return;

    const rawBody = await parseJsonBody(req);
    if (rawBody === null) {
      sendError(res, 400, 'Invalid JSON request payload.', 'INVALID_JSON');
      return;
    }

    const parsed = registrationInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      sendError(res, 400, 'Please check all required registration fields.', 'VALIDATION_ERROR', flat);
      return;
    }

    const config = getServerConfig(req);
    const supabase = createServiceSupabaseClient(req);
    const { name, rollNumber, email, section, branch } = parsed.data;

    const token = generateQrToken();
    const qrTokenHash = hashQrToken(token);

    const { data: inserted, error } = await supabase
      .from('registrations')
      .insert({
        name,
        roll_number: rollNumber,
        email,
        section,
        branch,
        qr_token_hash: qrTokenHash,
        status: 'PENDING',
      })
      .select('id, name, roll_number, email, section, branch, status, created_at')
      .single();

    if (error) {
      if (error.code === '23505') {
        sendError(
          res,
          409,
          `Roll number ${rollNumber} is already registered. Use "Recover My QR" to view your pass without creating a duplicate.`,
          'DUPLICATE_ROLL_NUMBER'
        );
        return;
      }

      sendError(res, 500, 'Could not complete registration. Please try again.', 'DB_INSERT_FAILED');
      return;
    }

    const verifyUrl = `${config.publicUserUrl}/verify/${token}`;
    const qrDataUrl = await generateQrPngDataUrl(verifyUrl);

    sendJson(res, 201, {
      registration: {
        id: inserted.id,
        name: inserted.name,
        rollNumber: inserted.roll_number,
        email: inserted.email,
        section: inserted.section,
        branch: inserted.branch,
        status: inserted.status,
        createdAt: inserted.created_at,
      },
      qr: {
        token,
        verifyUrl,
        dataUrl: qrDataUrl,
      },
      message:
        'Registration submitted successfully. Please show this QR code to an authorized NxGen host for verification.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    sendError(res, 500, message, 'REGISTER_ERROR');
  }
}
