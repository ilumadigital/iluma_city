import { nexiSandboxDocumentId } from '@/lib/city-nexi-sandbox';
import { paymentHtml } from '@/lib/city-payment-page';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  if (!nexiSandboxDocumentId()) {
    return paymentHtml('Η δοκιμή δεν είναι διαθέσιμη','',404);
  }
  return paymentHtml('Επιστροφή από το Nexi Sandbox',
    '<p>Ολοκληρώθηκε η επιστροφή από τη δοκιμαστική σελίδα της Nexi.</p>'+
    '<p>Η δοκιμαστική επιστροφή δεν καταχωρίζει είσπραξη στο City.</p><a href="/">Επιστροφή στο City</a>');
}
