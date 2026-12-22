import { paymentPortalConfig } from '@/lib/city-payment-links';
import { resolveSmsLink } from '@/lib/city-sms-links';
import { withCityTenant } from '@/lib/city-tenant';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Type': 'text/plain; charset=utf-8',
};

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const config = paymentPortalConfig();
  if (config && /^[\w-]{22}$/.test(code) && process.env.CITY_CRM_ENABLED === 'true') {
    try {
      const url = await withCityTenant(config.actor, config.org, 'finance', (db) =>
        resolveSmsLink(db, config, code),
      );
      if (url) return new Response(null, { status: 302, headers: { ...headers, Location: url } });
    } catch {
      return new Response('Η υπηρεσία δεν είναι διαθέσιμη. Δοκιμάστε ξανά σε λίγο.', {
        status: 503,
        headers,
      });
    }
  }
  return new Response('Ο σύνδεσμος δεν είναι ενεργός. Επικοινωνήστε με την ILUMA.', { status: 404, headers });
}
