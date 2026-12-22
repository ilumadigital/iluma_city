import {invoiceTasks} from '@/lib/city-invoice-tasks';
import { NextResponse, type NextRequest } from 'next/server';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { financialId, financialText, FinancialInputError } from '@/lib/city-financial-fields';
import { encryptIntegrationCredentials, decryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { controlState } from '@/lib/city-automation';
import { listProposals } from '@/lib/city-proposals';
import { verifyPaymentLink, paymentPortalConfig, readPublicRequest, linkUrl } from '@/lib/city-payment-links';
import { bulker, mobile, encoding, parseBulker } from '@/lib/city-bulker';
import { defaultMail, mailFor } from '@/lib/city-offer-options';
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
function fail(message: string): never {
  throw new CityAccessError(409, message);
}
async function handle(req: NextRequest, write: boolean) {
  try {
    const user = await getVerifiedCityUserId(req);
    if (!user || process.env.CITY_CRM_ENABLED !== 'true') return json({}, 403);
    if (
      write &&
      (req.headers.get('origin') !== process.env.BETTER_AUTH_URL ||
        req.headers.get('content-type') !== 'application/json' ||
        !/^\d{1,5}$/.test(req.headers.get('content-length') || ''))
    )
      return json({}, 400);
    const input = write ? await req.json() : {};
    const op = write ? input.action : req.nextUrl.searchParams.get('view');
    const tenant = req.headers.get('x-city-organization-id');
    const result = await withCityTenant(user, tenant, !write&&op==='counts'?'read':'finance', async (db, org, role) => {
      const admin = ['admin', 'owner'].includes(role);
      if (!write && op === 'counts')
        return {
          data: (
            await db.query(
              `SELECT
 (SELECT count(*)::int FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL AND client_id IS NULL AND status='to_call') AS leads,
 (SELECT count(*)::int FROM (
    SELECT jsonb_array_elements_text(dates) AS day FROM (
      SELECT dates FROM (
        SELECT r.dates,r.captured_at FROM city_crm.recent_transmissions r JOIN city_crm.integration_credentials c
          ON c.organization_id=r.organization_id AND c.provider='mydata' AND c.updated_at=r.credentials_at WHERE r.organization_id=$1
        UNION ALL
        SELECT (SELECT jsonb_agg(d->>'issue_date') FROM jsonb_array_elements(s.documents) d
          WHERE d->>'source'='transmitted' AND d->>'cancelled_by_mark' IS NULL),s.captured_at
          FROM city_crm.mydata_snapshot s JOIN city_crm.integration_credentials c
          ON c.organization_id=s.organization_id AND c.provider='mydata' AND c.updated_at=s.credentials_at WHERE s.organization_id=$1
      ) snapshots ORDER BY captured_at DESC LIMIT 1
    ) latest
 ) docs WHERE day::date BETWEEN (now() AT TIME ZONE 'Europe/Athens')::date-6 AND (now() AT TIME ZONE 'Europe/Athens')::date) AS invoices,
 (SELECT count(*)::int FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND state='pending') AS "bank-transfers",
 (SELECT count(*)::int FROM city_crm.proposals p WHERE organization_id=$1 AND state IN ('accepted','rejected') AND resolved_at>now()-interval '90 days' AND NOT EXISTS(SELECT 1 FROM city_crm.notice_reads WHERE organization_id=$1 AND recipient=$2 AND notice='proposal:'||p.id)) AS proposals,
 (SELECT count(*)::int FROM city_crm.financial_agreements a JOIN city_crm.proposals p ON p.organization_id=a.organization_id AND p.agreement_id=a.id WHERE a.organization_id=$1 AND (a.finalized_at IS NULL OR EXISTS (SELECT 1 FROM city_crm.office_events e WHERE e.organization_id=$1 AND e.kind='settlement' AND e.target=a.id AND e.state='pending')) AND NOT EXISTS(SELECT 1 FROM city_crm.office_events e WHERE e.organization_id=$1 AND kind='archive' AND target=a.id AND state='hidden')) AS projects`,
              [org, user],
            )
          ).rows[0],
        };
      if (!write && op === 'tasks') return {data:await invoiceTasks(db,org)};
      if (write && op === 'task') {
        const state=input.state ?? (input.done===true?'done':input.done===false?'open':null);
        if (!['open','progress','done'].includes(state)) fail('Μη έγκυρη κατάσταση εργασίας.');
        const updated=await db.query(
          "UPDATE city_crm.office_events SET state=$3 WHERE organization_id=$1 AND kind='invoice' AND target=$2 AND ($4::text IS NULL OR state=$4)",
          [org, financialId(input.id), state,input.previous??null],
        );
        if (!updated.rowCount) fail('Η εργασία άλλαξε. Ανανέωσε τη λίστα.');
        return { data: {} };
      }
      if (write && op === 'archive') {
        const id = financialId(input.id);
        const a = (
          await db.query(
            'SELECT client_id FROM city_crm.financial_agreements WHERE organization_id=$1 AND id=$2',
            [org, id],
          )
        ).rows[0];
        if (!a) fail('Δεν βρέθηκε συμφωνία.');
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          org + ':financial:client:' + a.client_id,
        ]);
        if (input.hide) {
          const blockers = await db.query(
            `SELECT 1 FROM city_crm.financial_receivables r
 LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=$1 AND q.receivable_id=r.id
 WHERE r.organization_id=$1 AND r.agreement_id=$2 AND (
 EXISTS(SELECT 1 FROM city_crm.financial_allocations WHERE organization_id=$1 AND receivable_id=r.id)
 OR EXISTS(SELECT 1 FROM city_crm.financial_billing_cycles WHERE organization_id=$1 AND agreement_id=$2)
 OR EXISTS(SELECT 1 FROM city_crm.financial_public_links WHERE organization_id=$1 AND request_id=q.id AND revoked_at IS NULL AND expires_at>now())
 OR EXISTS(SELECT 1 FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND request_id=q.id AND state<>'rejected')
 OR EXISTS(SELECT 1 FROM city_crm.nexi_live_attempts WHERE organization_id=$1 AND request_id=q.id)
 OR EXISTS(SELECT 1 FROM city_crm.financial_documents d JOIN city_crm.financial_email_queue m ON m.organization_id=$1 AND m.document_id=d.id WHERE d.organization_id=$1 AND d.request_id=q.id AND m.finished_as IS NULL))`,
            [org, id],
          );
          if (blockers.rowCount)
            fail(
              'Έλεγξε ενεργούς συνδέσμους και ουρά email. Συμφωνίες με κατανομές, καταθέσεις, Nexi ή συνδρομές διατηρούνται. Ανάκληση συνδέσμου μόνο για επιβεβαιωμένο demo.',
            );
        }
        await db.query(
          "INSERT INTO city_crm.office_events(organization_id,kind,target,state) VALUES($1,'archive',$2,$3) ON CONFLICT(organization_id,kind,target) DO UPDATE SET state=excluded.state,actor=excluded.actor,created_at=now()",
          [org, id, input.hide ? 'hidden' : 'visible'],
        );
        return { data: {} };
      }
      if (!admin) throw new CityAccessError(403, 'Απαιτείται διαχειριστής.');
      const s =
        (await db.query('SELECT * FROM city_crm.office_settings WHERE organization_id=$1', [org])).rows[0] ??
        {};
      if (!write && op === 'settings')
        return {
          data: {
            sender: s.sender,
            pid: s.pid,
            enabled: s.enabled,
            configured: !!s.sms_secret,
            template: s.template ?? defaultMail,
          },
        };
      if (write && op === 'settings') {
        const sender = financialText(input.sender, 15, 'Sender ID'),
          pid = financialText(input.pid, 20, 'PID');
        const key = financialText(input.key, 500, 'Κλειδί');
        const secret = key ? encryptIntegrationCredentials(org, 'bulker', { key }) : s.sms_secret;
        const enabled = input.enabled === true;
        if (
          (enabled && (!secret || !sender || !input.https)) ||
          (sender && !/^(?:[A-Za-z0-9 ]{1,11}|\d{1,15})$/.test(sender)) ||
          !/^\d*$/.test(pid)
        )
          fail('Έλεγξε κλειδί, αποστολέα, PID και επιβεβαίωση HTTPS.');
        const template = { subject: input.subject, body: input.body };
        mailFor({ client: '', title: '', link: '' }, template);
        await db.query(
          `INSERT INTO city_crm.office_settings(organization_id,template,sms_secret,sender,pid,enabled) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(organization_id) DO UPDATE SET template=excluded.template,sms_secret=excluded.sms_secret,sender=excluded.sender,pid=excluded.pid,enabled=excluded.enabled`,
          [org, template, secret, sender, pid, enabled],
        );
        return { data: { message: 'Αποθηκεύτηκε.' } };
      }
      const kind = input.kind === 'payment' ? 'sms-payment' : 'sms-offer';
      if (!write || !['status', 'send', 'dlr', 'balance'].includes(op)) fail('Μη έγκυρη ενέργεια.');
      const id = op === 'balance' ? null : financialId(input.id);
      const old = (
        await db.query(
          'SELECT state,seq::text,charge FROM city_crm.office_events WHERE organization_id=$1 AND kind=$2 AND target=$3',
          [org, kind, id],
        )
      ).rows[0];
      if (op === 'status') return { data: { enabled: s.enabled, event: old } };
      if (
        !s.enabled ||
        !s.sms_secret ||
        process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED === 'true' ||
        (await controlState(db, org)).paused
      )
        fail('Οι αποστολές είναι ανενεργές.');
      const auth: Record<string, string> = {
        auth_key: String(decryptIntegrationCredentials(org, 'bulker', s.sms_secret).key),
      };
      if (s.pid) auth.pid = s.pid;
      if (op === 'balance') return { job: { org, op, params: auth, seq: '' } };
      if (op === 'dlr' && old && !['Παραδόθηκε', 'Δεν παραδόθηκε'].includes(old.state))
        return { job: { org, op, params: { ...auth, id: old.seq }, seq: old.seq } };
      if (op !== 'send' || old || !id) fail('Έχει ήδη ζητηθεί αποστολή. Έλεγξε το ιστορικό.');
      const to = mobile(financialText(input.to, 60, 'Κινητό', true));
      if (!to) fail('Δώσε διεθνή αριθμό με + ή 00.');
      const text = financialText(input.text, 800, 'SMS', true);
      if (kind === 'sms-offer') {
        const o = (await listProposals(db, org)).find((o) => o.id === id);
        if (!o?.link || input.link !== o.link) fail('Μη ενεργή προσφορά.');
      } else {
        const config = paymentPortalConfig();
        const nonce =
          config && typeof input.link === 'string'
            ? verifyPaymentLink(input.link.split('/').pop(), config)
            : null;
        const r = nonce ? await readPublicRequest(db, org, nonce) : null;
        if (
          !nonce ||
          linkUrl(nonce, org) !== input.link ||
          !r ||
          r.requestId !== id ||
          BigInt(r.paidCents) >= BigInt(r.snapshot.amountCents)
        )
          fail('Μη ενεργή απαίτηση.');
      }
      if (!text.includes(input.link)) fail('Χρειάζεται ο πλήρης σύνδεσμος.');
      const q = await db.query(
        "INSERT INTO city_crm.office_events(organization_id,kind,target,state) VALUES($1,$2,$3,'Αβέβαιο αποτέλεσμα') ON CONFLICT DO NOTHING RETURNING seq::text",
        [org, kind, id],
      );
      if (!q.rowCount) fail('Η αποστολή έχει ήδη ζητηθεί.');
      const seq = q.rows[0].seq;
      return {
        job: {
          org,
          op,
          seq,
          params: { ...auth, id: seq, from: s.sender, to, text, coding: encoding(text).coding },
        },
      };
    });
    if (!result.job) return json(result.data);
    const { op: operation, org, params, seq } = result.job;
    const raw = await bulker(operation === 'send' ? 'sms' : operation, params);
    if (operation === 'balance')
      return json({
        message: /^OK;\d+(\.\d+)?$/.test(raw.trim())
          ? 'Υπόλοιπο ' + raw.trim().split(';')[1]
          : 'Αδυναμία ελέγχου υπολοίπου.',
      });
    const outcome = parseBulker(raw, seq, operation === 'dlr');
    if (outcome.state !== 'Αβέβαιο αποτέλεσμα')
      await withCityTenant(user, org, 'finance', (db, org) =>
        db.query(
          `UPDATE city_crm.office_events SET state=CASE WHEN state IN ('Παραδόθηκε','Δεν παραδόθηκε') OR (state='Ενδιάμεση κατάσταση' AND $5) THEN state ELSE $3 END,charge=coalesce($4,charge) WHERE organization_id=$1 AND seq=$2 AND kind IN ('sms-offer','sms-payment')`,
          [org, seq, outcome.state, outcome.charge ?? null, operation === 'send'],
        ),
      );
    return json({ message: outcome.state });
  } catch (e) {
    if (e instanceof CityAccessError || e instanceof FinancialInputError)
      return json({ error: e.message }, e instanceof CityAccessError ? e.status : 400);
    return json({ error: 'Δεν επιβεβαιώθηκε το αποτέλεσμα. Έλεγξε το ιστορικό πριν συνεχίσεις.' }, 503);
  }
}
export const GET = (req: NextRequest) => handle(req, false);
export const POST = (req: NextRequest) => handle(req, true);
