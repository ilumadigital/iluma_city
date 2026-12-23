import { paymentPortalConfig } from '@/lib/city-payment-links';
import { resolveSmsLink } from '@/lib/city-sms-links';
import { withCityTenant } from '@/lib/city-tenant';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Type': 'text/plain; charset=utf-8',
};

export async function smsRedirect(code: string, kind?: 'sms-offer' | 'sms-payment') {
  const config = paymentPortalConfig();
  if (config && (/^[\w-]{22}$/.test(code) || (!kind && /^[A-Za-z0-9]{6}$/.test(code))) && process.env.CITY_CRM_ENABLED === 'true') {
    try {
      const url = await withCityTenant(config.actor, config.org, 'finance', (db) =>
        resolveSmsLink(db, config, code, kind),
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
