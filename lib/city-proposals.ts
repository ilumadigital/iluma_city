import 'server-only';
import { pricing, terms, response, type Term } from './city-offer-options';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { paymentPortalConfig } from './city-payment-links';
import {
  financialText,
  financialAmount,
  financialDate,
  financialEmail, financialId,
  centsInput,
} from './city-financial-fields';
import { financialAction } from './city-financial-actions';
import { applyFinancialAction } from './city-financial-db';
import { projectAction } from './city-project-money';
import { saveWork } from './city-work';
import { CityAccessError } from './city-tenant';

type Config = NonNullable<ReturnType<typeof paymentPortalConfig>>;
type Item = { label: string; cents: string };
export type Proposal = {
  alert_state?: string;
  agreement_removed?: boolean;
  agreement_archived?: boolean;
  agreement_id: string | null;
  phone: string | null;
  content: { recipient?:string; mail?:{subject:string;body:string};rate: string; intro: string; sections: Term[] } | null;
  acceptance: ReturnType<typeof response> | null;
  delivery_started: string | null;
  delivery_result: string | null;
  id: string;
  series: string;
  revision: number;
  client_id: string;
  client: string;
  email: string | null;
  title: string;
  description: string;
  state: string;
  items: Item[];
  amount_cents: string;
  vat_cents: string;
  expires_on: string;
  active: boolean;
  link: string | null;
  responded_by: string | null;
  resolved_at: string | null;
};
const signature = (id: string, c: Config) =>
  createHmac('sha256', c.key)
    .update('city-proposal-v1:' + c.org + ':' + id)
    .digest('base64url');
export function proposalId(token: string, c: Config) {
  if (!/^[a-f0-9-]{36}\.[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  const id = token.slice(0, 36);
  if (!timingSafeEqual(Buffer.from(token.slice(37)), Buffer.from(signature(id, c)))) return null;
  return financialId(id);
}
const select = `SELECT p.*,(SELECT state FROM city_crm.office_events e WHERE e.organization_id=p.organization_id AND e.target=p.id AND e.kind='accepted') AS alert_state,p.expires_on::text AS expires_on,p.amount_cents::text AS amount_cents,p.vat_cents::text AS vat_cents,
 c.name AS client,c.email,c.phone,p.state='open' AND p.expires_on>=(now() AT TIME ZONE 'Europe/Athens')::date AS active
 FROM city_crm.proposals p JOIN city_crm.clients c ON c.organization_id=p.organization_id AND c.id=p.client_id
 WHERE p.organization_id=$1 AND c.deleted_at IS NULL`;
function offerUrl(id: string, c: Config) {
  return c.origin.origin + '/offers/' + id + '.' + signature(id, c);
}

export async function activeOfferLink(db: PoolClient, id:string, c:Config) {
  const {rowCount} = await db.query(
    `SELECT 1 FROM city_crm.proposals p JOIN city_crm.clients cl ON cl.organization_id=p.organization_id AND cl.id=p.client_id
     WHERE p.organization_id=$1 AND p.id=$2 AND cl.deleted_at IS NULL AND p.state='open'
     AND p.expires_on >= (now() AT TIME ZONE 'Europe/Athens')::date`, [c.org,id]);
  return rowCount ? offerUrl(id,c) : null;
}

export async function listProposals(db: PoolClient, org: string, clientId:string|null=null) {
  const c = paymentPortalConfig();
  const { rows } = await db.query<Proposal>(`
    SELECT x.*,x.agreement_id IS NOT NULL AND a.id IS NULL AS agreement_removed,
      ar.target IS NOT NULL AS agreement_archived
    FROM (${select} AND ($2::uuid IS NULL OR p.client_id=$2)) x
    LEFT JOIN city_crm.financial_agreements a ON a.organization_id=x.organization_id AND a.id=x.agreement_id
    LEFT JOIN city_crm.office_events ar ON ar.organization_id=x.organization_id AND ar.target=a.id
      AND ar.kind='archive' AND ar.state='hidden'
    ORDER BY x.created_at DESC,x.revision DESC`, [org,clientId]);
  return rows.map((p) => ({
    ...p,
    link: p.active && c?.org === org ? offerUrl(p.id,c) : null,
  }));
}
export async function addProposal(db: PoolClient, org: string, input: Record<string, unknown>) {
  const client = financialId(input.client_id);
  const title = financialText(input.title, 160, 'Τίτλος', true);
  const description = financialText(input.description, 900, 'Όροι');
  const expires = financialDate(input.expires_on, 'Λήξη', true);
  const mail=input.mail as Record<string,unknown>|undefined;
  let recipient: string | undefined;
  if (mail) {
    const contact=(await db.query('SELECT email FROM city_crm.clients WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',[org,client])).rows[0];
    const chosen=financialEmail(input.recipient ?? contact?.email,true);
    // Keep the live client default unless a specific recipient was chosen for this offer.
    if (chosen && chosen!==contact?.email) recipient=chosen;
  }
  const content =
    input.rate === undefined
      ? null
      : {
          ...(recipient?{recipient}:{}),
          mail:mail?{subject:financialText(mail.subject,180,'Θέμα email',true),body:financialText(mail.body,2500,'Μήνυμα',true)}:undefined,
          rate: financialText(input.rate, 8, 'ΦΠΑ', true),
          intro: financialText(input.intro, 1200, 'Εισαγωγή'),
          sections: terms(input.sections),
        };
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 12)
    throw new CityAccessError(400, 'Χρειάζονται 1 έως 12 υπηρεσίες.');
  const items: Item[] = input.items.map((r) => ({
    label: financialText(r?.label, 100, 'Υπηρεσία', true),
    cents: String(financialAmount(r?.amount, 'Αξία')),
  }));
  const vat = content
    ? pricing(
        items.map((i) => ({ amount: centsInput(i.cents) })),
        content.rate,
      ).vat
    : financialAmount(input.vat, 'ΦΠΑ', true);
  const total = items.reduce((sum, r) => sum + BigInt(r.cents), vat);
  if (input.target && financialAmount(input.target, 'Στόχος') !== total)
    throw new CityAccessError(400, 'Διόρθωσε τις καθαρές αξίες για να συμφωνεί το σύνολο.');
  if (total > BigInt('999999999999999')) throw new CityAccessError(400, 'Μη έγκυρο σύνολο.');
  let series = financialId(input.key),
    revision = 1;
  if (input.previous) {
    const old = await db.query(
      `UPDATE city_crm.proposals SET state='withdrawn',resolved_at=now()
    WHERE organization_id=$1 AND id=$2 AND client_id=$3 AND state='open' RETURNING series,revision`,
      [org, financialId(input.previous), client],
    );
    if (!old.rowCount) throw new CityAccessError(409, 'Η προσφορά έκλεισε.');
    series = old.rows[0].series;
    revision = old.rows[0].revision + 1;
  }
  const result = await db.query(
    `INSERT INTO city_crm.proposals(organization_id,series,revision,client_id,title,description,items,amount_cents,vat_cents,expires_on,content)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11 FROM city_crm.clients
 WHERE organization_id=$1 AND id=$4 AND deleted_at IS NULL AND $10::date>=(now() AT TIME ZONE 'Europe/Athens')::date
 ON CONFLICT DO NOTHING RETURNING id`,
    [
      org,
      series,
      revision,
      client,
      title,
      description,
      JSON.stringify(items),
      String(total),
      String(vat),
      expires,
      content,
    ],
  );
  if (!result.rowCount)
    throw new CityAccessError(409, 'Έλεγξε τον πελάτη, την ημερομηνία λήξης και τις υπάρχουσες εκδόσεις.');
  return result.rows[0];
}
export async function respondProposal(
  db: PoolClient,
  org: string,
  user: string,
  id: string,
  action?: string,
  name?: string,
  form?: FormData,
) {
  const {
    rows: [offer],
  } = await db.query<Proposal>(select + ' AND p.id=$2' + (action ? ' FOR UPDATE OF p' : ''), [org, id]);
  if (!offer?.active) throw new CityAccessError(404, 'Δεν υπάρχει ενεργή προσφορά.');
  if (!action) return offer;
  if (!['accepted', 'rejected'].includes(action)) throw new CityAccessError(400, 'Μη έγκυρη επιλογή.');
  const signer = financialText(name, 120, 'Ονοματεπώνυμο', true);
  let agreement = null;
  if (action === 'accepted') {
    offer.acceptance = response(
      BigInt(offer.amount_cents),
      offer.content?.sections ?? [],
      offer.content ? form : undefined,
    );
    const option = offer.items.map((i) => i.label + ' · ' + centsInput(i.cents) + ' EUR').join('\n');
    const today=(await db.query("SELECT (now() AT TIME ZONE 'Europe/Athens')::date::text AS day")).rows[0].day;
    const accepted = (await applyFinancialAction(
      db,
      org,
      user,
      randomUUID(),
      financialAction({
        action: 'save',
        intent: 'finalize',
        clientId: offer.client_id,
        title: offer.title,
        category: 'Προσφορά',
        agreedOn:today,startsOn:today,
        offerReference: offer.series + ' / ' + offer.revision,
        recipientEmail: offer.content?.recipient ?? '',
        description: option + '\n' + offer.description,
        amount: centsInput(offer.amount_cents),
        currency: 'EUR',
        vatIncluded: true,
        vat: centsInput(offer.vat_cents),
        installments: offer.acceptance.plan,
      }),
      offer.acceptance.request ? 'await-settlement' : 'issue',
    )) as { id: string; version: number };
    agreement = accepted.id;
    const card = await saveWork(db, org, {
      kind: 'board',
      id: randomUUID(),
      version: 0,
      title: offer.title,
      stage: 'Κλεισμένο',
      priority: 2,
      category: 'Προσφορά',
      client_id: offer.client_id,
      notes: offer.items.map((i) => i.label).join('\n'),
    });
    await projectAction(db, org, {
      action: 'link',
      id: card.id,
      version: card.version,
      agreement: accepted.id,
      agreementVersion: accepted.version,
      kind: 'base',
      deposit: offer.acceptance.plan.length>1,
    });
  }
  await db.query(
    'UPDATE city_crm.proposals SET state=$3,resolved_at=now(),agreement_id=$4,responded_by=$5,acceptance=$6 WHERE organization_id=$1 AND id=$2',
    [org, id, action, agreement, signer, offer.acceptance],
  );
  if (agreement) {
    await db.query(
      "INSERT INTO city_crm.office_events(organization_id,kind,target,state) VALUES($1,'accepted',$2,'waiting')",
      [org, id],
    );
    if (offer.acceptance?.request)
      await db.query(
        "INSERT INTO city_crm.office_events(organization_id,kind,target,state,detail) VALUES($1,'settlement',$2,'pending',$3)",
        [org, agreement, offer.acceptance.request],
      );
  }
  return offer;
}
