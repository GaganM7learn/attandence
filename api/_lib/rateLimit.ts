import type { VercelRequest, VercelResponse } from '@vercel/node';
import { hashRateKey } from './crypto.js';
import { getServerConfig } from './env.js';
import { getClientIp, sendError } from './http.js';
import { createServiceSupabaseClient } from './supabase.js';

// Fallback in-memory window cache if DB rate_limits RPC is unavailable in local dev
const localRateStore = new Map<string, { windowStartMs: number; count: number }>();

export function clearLocalRateLimits(): void {
  localRateStore.clear();
}

export async function enforceRateLimit(
  req: VercelRequest,
  res: VercelResponse,
  options: {
    namespace: string;
    identifier?: string;
    maxHits: number;
    windowSeconds: number;
  }
): Promise<boolean> {
  const config = getServerConfig(req);
  const ip = getClientIp(req);
  const rateKey = hashRateKey(
    options.namespace,
    options.identifier ? `${ip}:${options.identifier}` : ip,
    config.sessionSecret
  );

  try {
    const supabase = createServiceSupabaseClient(req);
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_rate_key: rateKey,
      p_max_hits: options.maxHits,
      p_window_seconds: options.windowSeconds,
    });

    if (!error && data && typeof data === 'object' && 'allowed' in data) {
      if (!data.allowed) {
        res.setHeader('Retry-After', String(options.windowSeconds));
        sendError(
          res,
          429,
          'Too many requests. Please wait a moment and try again.',
          'RATE_LIMITED'
        );
        return false;
      }
      return true;
    }
  } catch {
    // Fall back to in-memory limiter if RPC fails unexpectedly
  }

  const now = Date.now();
  const windowMs = options.windowSeconds * 1000;
  const entry = localRateStore.get(rateKey);

  if (!entry || now - entry.windowStartMs > windowMs) {
    localRateStore.set(rateKey, { windowStartMs: now, count: 1 });
    return true;
  }

  entry.count += 1;
  if (entry.count > options.maxHits) {
    res.setHeader('Retry-After', String(options.windowSeconds));
    sendError(res, 429, 'Too many requests. Please wait a moment and try again.', 'RATE_LIMITED');
    return false;
  }

  return true;
}
