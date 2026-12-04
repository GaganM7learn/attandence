import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getServerConfig } from './env.js';
import type { IncomingMessage } from 'node:http';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AdminSupabaseClient = SupabaseClient<any, 'public', any>;

let overrideAdminClient: AdminSupabaseClient | null = null;
let overrideAuthClientFactory: (() => AdminSupabaseClient) | null = null;

/**
 * Allows automated integration tests to inject an in-memory Supabase test double.
 */
export function __setTestSupabaseClients(
  adminClient: AdminSupabaseClient | null,
  authClientFactory?: (() => AdminSupabaseClient) | null
): void {
  overrideAdminClient = adminClient;
  overrideAuthClientFactory = authClientFactory ?? null;
}

export function createServiceSupabaseClient(req?: IncomingMessage): AdminSupabaseClient {
  if (overrideAdminClient) {
    return overrideAdminClient;
  }
  const config = getServerConfig(req);
  return createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createAnonAuthSupabaseClient(req?: IncomingMessage): AdminSupabaseClient {
  if (overrideAuthClientFactory) {
    return overrideAuthClientFactory();
  }
  const config = getServerConfig(req);
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
