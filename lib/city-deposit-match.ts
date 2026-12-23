import 'server-only';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { CityAccessError } from './city-tenant';
import { localArchive } from './city-mydata-archive';
import { decryptMydataCredentials } from './city-settings-crypto';
import { athensDay } from './city-live-fields';
import {
  calculateMydataCollectibles,
  billingVatKey,
  uniqueBillingClients,
  type BillingClient,
} from './mydata-client-matches.ts';
import { readInvoiceReceipts, type ReceiptClaim } from './city-invoice-receipts';
import { receiptCents } from './city-receipt-amounts';
import { recordInvoiceAllocation } from './city-invoice-reconciliation';

export type Candidate = { mark: string; label: string; date: string; cents: string };
type Context = { db: PoolClient; org: string; user: string; clientId: string };
type Options = {
  options: Candidate[];
  message?: string;
  identity?: Omit<ReceiptClaim, 'mark' | 'grossCents'>;
};
const empty = (message: string): Options => ({ options: [], message });

// Read only the published local ledger. Opening the form never contacts AADE.
async function candidates({ db, org, user, clientId }: Context): Promise<Options> {
  const {
    rows: [account],
  } = await db.query<{ encrypted: string; revision: string }>(
    `
    SELECT c.encrypted_payload AS encrypted,c.updated_at::text AS revision
    FROM city_crm.integration_credentials c JOIN city_crm.members m USING(organization_id)
    WHERE c.organization_id=$1 AND c.provider='mydata' AND m.auth_user_id=$2 AND m.role IN ('owner','admin')`,
    [org, user],
  );
  if (!account) return empty('Η αντιστοίχιση απαιτεί πρόσβαση διαχειριστή και σύνδεση myDATA.');
  const { rows } = await db.query<BillingClient>(
    `
    SELECT c.id,c.name,b.vat_country,b.vat_number FROM city_crm.clients c JOIN city_crm.client_billing_profiles b
      ON (b.organization_id,b.client_id)=(c.organization_id,c.id)
    WHERE c.organization_id=$1 AND c.deleted_at IS NULL AND b.vat_number IS NOT NULL AND b.vat_country IS NOT NULL`,
    [org],
  );
  const customer = rows.find((c) => c.id === clientId);
  if (!customer) return empty('Συμπλήρωσε το ΑΦΜ του πελάτη για αναζήτηση τιμολογίων.');
  const { vat_number: vat, vat_country: country } = customer;
  const key = billingVatKey(country, vat);
  if (!uniqueBillingClients(rows).has(key))
    return empty('Το ΑΦΜ δεν αντιστοιχεί σε μοναδική καρτέλα πελάτη.');
  const issuer = decryptMydataCredentials(org, account.encrypted).issuerVat;
  if (!issuer) return empty('Δεν έχει οριστεί ΑΦΜ εκδότη.');
  const archive = await localArchive(
    db,
    { ...account, org, actor: user },
    { from: '1900-01-01', to: athensDay(new Date()), vat, reviewCredits: true },
  );
  if (!archive.verified)
    return empty('Το αρχείο myDATA δεν έχει ολοκληρωθεί. Η αντιστοίχιση μπορεί να γίνει αργότερα.');
  const sent = archive.documents.filter((d) => d.source === 'transmitted');
  const amounts = calculateMydataCollectibles(sent, issuer);
  const receipts = await readInvoiceReceipts(db, org, Array.from(amounts.keys()));
  const paid = new Set(receipts.filter((r) => !r.voided).map((r) => r.invoice_mark));
  const options: Candidate[] = [];
  for (const d of sent) {
    if (
      !d.counterpart_country ||
      !d.counterpart_vat ||
      billingVatKey(d.counterpart_country, d.counterpart_vat) !== key ||
      paid.has(d.mark)
    )
      continue;
    const value = amounts.get(d.mark);
    if (
      !value?.collectibleCents ||
      value.review ||
      value.collectibleCents === '0' ||
      receiptCents(d.gross) !== BigInt(value.collectibleCents)
    )
      continue;
    options.push({
      mark: d.mark,
      cents: value.collectibleCents,
      date: d.issue_date,
      label: [d.series, d.serial].filter(Boolean).join(' ') || 'Τιμολόγιο',
    });
  }
  return {
    options,
    identity: {
      issuer,
      clientId,
      vat,
      country,
      archiveAt: archive.complete ? archive.captured!.toISOString() : null,
    },
  };
}

export async function depositChoices(context: Context) {
  const { options, message } = await candidates(context);
  return { options, message };
}

// Validate again under the client's financial lock, before any payments are inserted.
export async function prepareMatches(context: Context, marks: (string | null)[], amounts: string[]) {
  if (!marks.length) return;
  const { options, identity } = await candidates(context);
  const unique = new Set(marks.filter(Boolean));
  if (
    !identity ||
    marks.length !== amounts.length ||
    unique.size !== marks.filter(Boolean).length ||
    marks.some((m, i) => m !== null && !options.some((o) => o.mark === m && o.cents === amounts[i]))
  )
    throw new CityAccessError(409, 'Η αντιστοίχιση άλλαξε ή δεν είναι διαθέσιμη. Έλεγξε ξανά τα τιμολόγια.');
  return async (i: number, paymentId: string) => {
    const mark = marks[i];
    if (mark)
      await recordInvoiceAllocation(
        context.db,
        context.org,
        context.user,
        { ...identity, mark, grossCents: amounts[i] },
        randomUUID(),
        paymentId,
        BigInt(amounts[i]),
      );
  };
}
