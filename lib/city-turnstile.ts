// This module is used only on the server. Never infer the origin from the request.
export const siteKey = '0x4AAAAAADiD6SNdoOTmBf5Z';
export function requiresTurnstile(origin: string, secret?: string) {
  const local = ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
  return !local || !!secret;
}
export async function verifyTurnstile(
  origin: string,
  secret: string | undefined,
  token: string | null,
  action: 'city_entry' | 'city_login',
  send: typeof fetch = fetch,
) {
  if (!requiresTurnstile(origin, secret)) return true;
  if (!secret || !token?.trim() || token.length > 2048) return false;
  try {
    const result = await send('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ secret, response: token }),
    });
    if (!result.ok) return false;
    const data = await result.json();
    return (
      data.success === true && data.action === action && data.hostname === new URL(origin).hostname
    );
  } catch {
    return false;
  }
}
