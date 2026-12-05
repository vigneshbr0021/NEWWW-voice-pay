/**
 * VoicePay Stage 9 Reusable Fetch REST API Client
 * -----------------------------------------------
 * - Reads configurable base URL from `VITE_API_BASE_URL` (no hardcoded production URL).
 * - Attaches Bearer JWT from an in-memory getter registered by AuthContext (NEVER localStorage).
 * - Enforces request timeouts via AbortController.
 * - Normalizes network/CORS/HTTP errors into structured `ApiClientError` instances.
 * - NEVER silently fakes API success when the Python FastAPI backend is unreachable.
 */

export type ApiErrorKind =
  | 'NOT_CONFIGURED'
  | 'NETWORK_UNAVAILABLE'
  | 'TIMEOUT'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'BAD_REQUEST'
  | 'SERVER_ERROR';

export class ApiClientError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly detail: string;
  readonly isNetworkUnavailable: boolean;

  constructor(params: {
    kind: ApiErrorKind;
    status: number | null;
    detail: string;
    isNetworkUnavailable?: boolean;
  }) {
    super(params.detail);
    this.name = 'ApiClientError';
    this.kind = params.kind;
    this.status = params.status;
    this.detail = params.detail;
    this.isNetworkUnavailable = Boolean(params.isNetworkUnavailable);
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** Override Bearer token for a specific call; pass `null` to omit Authorization header */
  token?: string | null;
  /** Attach Authorization header automatically from in-memory AuthContext (default: true) */
  auth?: boolean;
  /** Request timeout in milliseconds (default: 10000ms) */
  timeoutMs?: number;
  /** Optional explicit base URL override (e.g., for testing /health) */
  baseUrlOverride?: string;
  headers?: Record<string, string>;
}

type AccessTokenGetter = () => string | null;
let inMemoryTokenGetter: AccessTokenGetter = () => null;

/**
 * Registers an in-memory Bearer token reader (called by AuthContext).
 * Tokens remain strictly in React memory and are never persisted to localStorage.
 */
export function setApiAccessTokenGetter(getter: AccessTokenGetter): void {
  inMemoryTokenGetter = getter;
}

export function getApiAccessToken(): string | null {
  try {
    return inMemoryTokenGetter();
  } catch {
    return null;
  }
}

function normalizeBaseUrl(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '');
}

/**
 * Returns the configured FastAPI backend base URL from Vite environment variables,
 * or empty string when running in Standalone Local Preview Mode.
 */
export function getConfiguredApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined;
  return normalizeBaseUrl(envUrl);
}

export function isBackendApiConfigured(): boolean {
  return getConfiguredApiBaseUrl().length > 0;
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>,
): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const full = `${baseUrl}${cleanPath}`;
  if (!query) return full;

  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query)) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      params.set(key, String(val));
    }
  }
  const qs = params.toString();
  return qs ? `${full}?${qs}` : full;
}

function extractErrorDetail(payload: unknown, fallback: string): string {
  if (!payload) return fallback;
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  if (typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (typeof obj.detail === 'string' && obj.detail.trim()) {
      return obj.detail.trim();
    }
    if (Array.isArray(obj.detail) && obj.detail.length > 0) {
      const first = obj.detail[0] as Record<string, unknown>;
      if (first && typeof first.msg === 'string') {
        const loc = Array.isArray(first.loc) ? first.loc.slice(1).join('.') : '';
        return loc ? `${loc}: ${first.msg}` : first.msg;
      }
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message.trim();
    }
  }
  return fallback;
}

function mapStatusToKind(status: number): ApiErrorKind {
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 422) return 'VALIDATION_ERROR';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 400 && status < 500) return 'BAD_REQUEST';
  return 'SERVER_ERROR';
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = normalizeBaseUrl(options.baseUrlOverride ?? getConfiguredApiBaseUrl());
  if (!baseUrl) {
    throw new ApiClientError({
      kind: 'NOT_CONFIGURED',
      status: null,
      detail:
        'VoicePay FastAPI backend URL (VITE_API_BASE_URL) is not configured. Start the Python FastAPI server locally and set VITE_API_BASE_URL in .env to enable live backend calls.',
      isNetworkUnavailable: true,
    });
  }

  const url = buildUrl(baseUrl, path, options.query);
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 10_000;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const shouldAttachAuth = options.auth !== false;
  if (shouldAttachAuth) {
    const resolvedToken =
      options.token !== undefined ? options.token : getApiAccessToken();
    if (resolvedToken) {
      headers.Authorization = `Bearer ${resolvedToken}`;
    }
  }

  const controller = new AbortController();
  const timeoutHandle = globalThis.setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    if (isAbort) {
      throw new ApiClientError({
        kind: 'TIMEOUT',
        status: null,
        detail: `VoicePay backend request timed out after ${Math.round(timeoutMs / 1000)}s (${baseUrl}). Ensure the Python FastAPI server is running.`,
        isNetworkUnavailable: true,
      });
    }
    throw new ApiClientError({
      kind: 'NETWORK_UNAVAILABLE',
      status: null,
      detail: `Unable to reach the VoicePay Python FastAPI backend at ${baseUrl}. Confirm uvicorn is running and CORS allows this origin.`,
      isNetworkUnavailable: true,
    });
  } finally {
    globalThis.clearTimeout(timeoutHandle);
  }

  let parsedBody: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (response.status !== 204) {
    try {
      if (contentType.includes('application/json')) {
        parsedBody = await response.json();
      } else {
        const text = await response.text();
        parsedBody = text || null;
      }
    } catch {
      parsedBody = null;
    }
  }

  if (!response.ok) {
    const fallback = `Backend request failed with HTTP ${response.status}.`;
    throw new ApiClientError({
      kind: mapStatusToKind(response.status),
      status: response.status,
      detail: extractErrorDetail(parsedBody, fallback),
      isNetworkUnavailable: false,
    });
  }

  return parsedBody as T;
}
