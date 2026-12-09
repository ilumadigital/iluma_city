import { paymentHtml } from '@/lib/city-payment-page';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  if (!process.env.CITY_GATEWAY_SANDBOX_DOCUMENT_ID) {
    return paymentHtml('Η δοκιμή δεν είναι διαθέσιμη','',404);
  }
  return paymentHtml('Επιστροφή από το Nexi Sandbox',
    '<p>Μπορείς να ελέγξεις την κατάσταση της δοκιμής στις πληρωμές STAGING του Gateway.</p>'+
    '<p>Η επιστροφή στη σελίδα δεν επιβεβαιώνει είσπραξη.</p><a href="/">Επιστροφή στο City</a>');
}
