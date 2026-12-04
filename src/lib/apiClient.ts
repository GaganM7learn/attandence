export interface ApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, string[]>;
  payload?: unknown;
}

function createApiError(
  status: number,
  message: string,
  code?: string,
  details?: Record<string, string[]>,
  payload?: unknown
): ApiError {
  const err = new Error(message) as ApiError;
  err.status = status;
  err.code = code;
  err.details = details;
  err.payload = payload;
  return err;
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    accessToken?: string;
    retries?: number;
  } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const maxRetries = options.retries ?? (method === 'GET' ? 2 : 0);

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (options.accessToken) {
        headers.Authorization = `Bearer ${options.accessToken}`;
      }

      const response = await fetch(path, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const data = isJson ? await response.json() : null;

      if (!response.ok) {
        if (TRANSIENT_STATUSES.has(response.status) && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }

        const msg =
          (data && typeof data === 'object' && 'error' in data && String(data.error)) ||
          (data && typeof data === 'object' && 'message' in data && String(data.message)) ||
          `Request failed with status ${response.status}.`;
        const code = data && typeof data === 'object' && 'code' in data ? String(data.code) : undefined;
        const details =
          data && typeof data === 'object' && 'details' in data
            ? (data.details as Record<string, string[]>)
            : undefined;
        throw createApiError(response.status, msg, code, details, data);
      }

      return data as T;
    } catch (err) {
      lastError = err;
      const isApiErr = err && typeof err === 'object' && 'status' in err;
      if (!isApiErr && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

export async function downloadAuthenticatedBlob(path: string, accessToken: string): Promise<Blob> {
  const response = await fetch(path, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await response.json();
      throw createApiError(
        response.status,
        data?.error || 'Download failed.',
        data?.code,
        undefined,
        data
      );
    }
    throw createApiError(response.status, `Download failed with status ${response.status}.`);
  }

  return response.blob();
}
