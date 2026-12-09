import type { NextRequest } from 'next/server';
import { escapeHtml } from '@/lib/city-payment-links';
import { paymentHtml } from '@/lib/city-payment-page';
import { nexiLiveConfig, nexiLiveOrder } from '@/lib/city-nexi-live';
import { readNexiPaymentStatus } from '@/lib/city-nexi-live-payments';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:NextRequest) {
  const config=nexiLiveConfig();
  const reference=request.nextUrl.searchParams.get('ref');
  const unavailable=()=>paymentHtml('Η προσπάθεια δεν βρέθηκε','',404);
  if (!config || request.headers.get('host')!==config.origin.host ||
      !reference || !nexiLiveOrder.test(reference)) return unavailable();
  try {
    const status=await readNexiPaymentStatus(config,reference);
    if (status==='unknown') return unavailable();
    const ref='<p class="muted">Αναφορά '+escapeHtml(reference)+'</p>';
    if (status==='received') return paymentHtml('Η πληρωμή καταχωρίστηκε',ref+
      '<p>Μπορείτε να ανοίξετε ξανά το αίτημα από το email για να δείτε το ενημερωμένο υπόλοιπο.</p>');
    if (status==='canceled') return paymentHtml('Η πληρωμή ακυρώθηκε',ref+
      '<p>Μπορείτε να ξεκινήσετε νέα προσπάθεια από τον σύνδεσμο του αιτήματος.</p>');
    return paymentHtml('Αναμονή επιβεβαίωσης',ref+
      '<p>Περιμένουμε επιβεβαίωση από τη Nexi. Μπορείτε να ελέγξετε ξανά την κατάσταση σε λίγο.</p>'+
      '<p><a class="secondary" href="?ref='+escapeHtml(reference)+'">Ανανέωση κατάστασης</a></p>');
  } catch {
    return paymentHtml('Προσωρινή αδυναμία ανάκτησης','<p>Δοκιμάστε ξανά σε λίγο.</p>',503);
  }
}
