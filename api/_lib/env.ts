import type { IncomingMessage } from 'node:http';

export interface ServerConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  publicUserUrl: string;
  sessionSecret: string;
  isProductionDeployment: boolean;
}

function getEnv(name: string): string {
  return (process.env[name] || '').trim();
}

export function isProductionEnvironment(): boolean {
  return process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
}

export function resolvePublicBaseUrl(req?: IncomingMessage): string {
  const configured = getEnv('PUBLIC_USER_URL').replace(/\/+$/, '');
  const isProd = isProductionEnvironment();

  if (configured) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(configured);
    } catch {
      throw new Error('PUBLIC_USER_URL must be a valid URL (e.g. https://your-app.vercel.app).');
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('PUBLIC_USER_URL must use https:// (or http:// for local development).');
    }
    const isPlaceholder = /YOUR-DOMAIN|REPLACE_WITH/i.test(configured);
    const isLocalhost = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(parsedUrl.hostname);
    if (isProd && (isPlaceholder || isLocalhost)) {
      throw new Error(
        'PUBLIC_USER_URL is misconfigured for production (cannot be localhost or placeholder).'
      );
    }
    if (isProd && parsedUrl.protocol !== 'https:') {
      throw new Error('PUBLIC_USER_URL must use https:// in production for mobile camera support.');
    }
    return configured;
  }

  if (isProd) {
    throw new Error('PUBLIC_USER_URL environment variable is required in production.');
  }

  const hostHeader = req?.headers?.host;
  if (hostHeader) {
    const proto =
      (req?.headers?.['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || 'http';
    return `${proto}://${hostHeader}`;
  }

  return 'http://localhost:5173';
}

export function getServerConfig(req?: IncomingMessage): ServerConfig {
  const supabaseUrl = getEnv('SUPABASE_URL') || getEnv('VITE_SUPABASE_URL');
  const supabaseAnonKey = getEnv('SUPABASE_ANON_KEY') || getEnv('VITE_SUPABASE_ANON_KEY');
  const supabaseServiceRoleKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  const sessionSecret = getEnv('SESSION_SECRET');

  if (!supabaseUrl) {
    throw new Error('Missing VITE_SUPABASE_URL (or SUPABASE_URL) environment variable.');
  }
  if (!supabaseAnonKey) {
    throw new Error('Missing VITE_SUPABASE_ANON_KEY environment variable.');
  }
  if (!supabaseServiceRoleKey) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY environment variable.');
  }
  if (!sessionSecret || sessionSecret.length < 16) {
    if (isProductionEnvironment()) {
      throw new Error('SESSION_SECRET must be configured (at least 16 characters) in production.');
    }
  }

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    publicUserUrl: resolvePublicBaseUrl(req),
    sessionSecret: sessionSecret || 'nxgen-local-dev-ephemeral-secret-change-in-prod',
    isProductionDeployment: isProductionEnvironment(),
  };
}
