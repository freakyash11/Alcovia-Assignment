// Simple fetch wrapper that prefixes calls with the BACKEND_URL
const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL || 'http://localhost:3001';

export async function apiFetch(path: string, options?: RequestInit): Promise<Response> {
  // path should start with '/'
  return fetch(`${BACKEND_URL}${path}`, options);
}
