import { IAuthService } from '../types/auth';
import { getConfiguredApiBaseUrl, isBackendApiConfigured } from './api/apiClient';
import { FastApiAuthAdapter } from './api/fastApiAuthAdapter';
import { DevAuthAdapter } from './devAuthAdapter';

/**
 * VoicePay Authentication Service Boundary (Stage 9)
 * --------------------------------------------------
 * - When `VITE_API_BASE_URL` is configured (e.g., `http://127.0.0.1:8000`),
 *   uses `FastApiAuthAdapter` to make live Fetch requests to the Python FastAPI backend.
 * - When `VITE_API_BASE_URL` is empty (Standalone Local Preview Mode),
 *   uses `DevAuthAdapter` without silently faking remote network calls.
 */
export const API_CONFIG = {
  baseUrl: getConfiguredApiBaseUrl(),
  mode: isBackendApiConfigured() ? 'fastapi-rest' : 'standalone-local-preview',
  plannedBackend: 'Python FastAPI + Pydantic + SQLAlchemy (Stage 9)',
} as const;

export const authService: IAuthService = isBackendApiConfigured()
  ? new FastApiAuthAdapter()
  : new DevAuthAdapter();

