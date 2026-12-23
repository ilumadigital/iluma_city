import {agreementCountSql} from '@/lib/city-agreement-status';
import {invoiceTasks} from '@/lib/city-invoice-tasks';
import { NextResponse, type NextRequest } from 'next/server';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { financialId, financialText, FinancialInputError } from '@/lib/city-financial-fields';
import { encryptIntegrationCredentials, decryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { controlState } from '@/lib/city-automation';
import { validateSmsLink } from '@/lib/city-sms-links';
import { bulker, mobile, smsMessage, smsSender, parseBalance, parseBulker } from '@/lib/city-bulker';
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
 (${agreementCountSql}) AS projects, $3::int AS can_message`,
              [org, user, admin ? 1 : 0],
            )
          ).rows[0],
        };
      if (!write && op === 'tasks') return {data:await invoiceTasks(db,org)};
      if (write && op === 'task') {
        const state=input.state ?? (input.done===true?'done':input.done===false?'open':null);
        if (!['open','progress','done'].includes(state)) fail('Μη έγκυρη κατάσταση εργασίας.');
        const updated=await db.query(
          "UPDATE city_crm.office_events SET state=$3 WHERE organization_id=$1 AND kind='invoice' AND target=$2 AND state IN ('open','progress','done') AND ($4::text IS NULL OR state=$4)",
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
      const managedKey = org === process.env.CITY_FINANCIAL_AUTOMATION_ORG
        ? process.env.CITY_BULKER_AUTH_KEY?.trim() : undefined;
      const configured = !!(managedKey || s.sms_secret);
      // A template-only row may predate automatic Bulker provisioning.
      const enabled = configured && (s.enabled === true || (!!managedKey && !s.sender && !s.sms_secret));
      if (!write && op === 'settings')
        return { data: {
          sender: smsSender, enabled, configured,
          managed: !!managedKey, template: s.template ?? defaultMail,
        } };
      if (write && op === 'settings') {
        const key = managedKey ? '' : financialText(input.key, 500, 'Κλειδί');
        const secret = key ? encryptIntegrationCredentials(org, 'bulker', { key }) : s.sms_secret;
        const active = input.enabled === true;
        if (active && !secret && !managedKey) fail('Πρόσθεσε πρώτα το κλειδί Bulker.');
        const template = { subject: input.subject, body: input.body };
        mailFor({ client: '', title: '', link: '' }, template);
        await db.query(
          `INSERT INTO city_crm.office_settings(organization_id,template,sms_secret,sender,pid,enabled)
           VALUES($1,$2,$3,$4,NULL,$5) ON CONFLICT(organization_id) DO UPDATE SET
           template=excluded.template,sms_secret=excluded.sms_secret,sender=excluded.sender,
           pid=excluded.pid,enabled=excluded.enabled`,
          [org, template, secret, smsSender, active],
        );
        return { data: { message: 'Οι ρυθμίσεις αποθηκεύτηκαν.' } };
      }
      if (!write || !['status', 'send', 'dlr', 'balance'].includes(op)) fail('Μη έγκυρη ενέργεια.');
      if (op !== 'balance' && !['offer','payment'].includes(input.kind)) fail('Μη έγκυρος τύπος SMS.');
      const kind = input.kind === 'payment' ? 'sms-payment' : 'sms-offer';
      const id = op === 'balance' ? null : financialId(input.id);
      const old = id && (
        await db.query(
          'SELECT state,seq::text,charge FROM city_crm.office_events WHERE organization_id=$1 AND kind=$2 AND target=$3',
          [org, kind, id],
        )
      ).rows[0];
      const retry = !!old?.state.startsWith('Σφάλμα · ');
      const paused = process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED === 'true' || (await controlState(db,org)).paused;
      const blocked = !configured ? 'Το κλειδί Bulker δεν έχει ρυθμιστεί.'
        : !enabled ? 'Τα SMS είναι απενεργοποιημένα.' : paused ? 'Οι αποστολές είναι σε παύση.' : '';
      const link = id && (op==='send' || op==='status') && (!old || retry)
        ? await validateSmsLink(db,org,kind,id,input.link) : null;
      if (op === 'status') return { data: { enabled: !blocked, message: blocked, event: old, short: link?.url, fields:link?.fields } };
      if (!configured) fail('Δεν υπάρχει σύνδεση με τη Bulker.');
      const auth: Record<string, string> = {
        auth_key: managedKey || String(decryptIntegrationCredentials(org, 'bulker', s.sms_secret).key),
      };
      if (op === 'balance') return { job: { org, op, params: auth, seq: '' } };
      if (op === 'dlr' && old && !retry && !['Παραδόθηκε', 'Δεν παραδόθηκε'].includes(old.state))
        return { job: { org, op, params: { ...auth, id: old.seq }, seq: old.seq } };
      if (op !== 'send' || !id || (old && !retry)) fail('Έχει ήδη ζητηθεί αποστολή. Έλεγξε το ιστορικό.');
      if (blocked) fail(blocked);
      if (!link) fail(kind==='sms-offer' ? 'Η προσφορά δεν είναι ενεργή.' : 'Ο σύνδεσμος πληρωμής δεν είναι ενεργός.');
      const to = mobile(financialText(input.to, 60, 'Κινητό', true));
      if (!to) fail('Δώσε ελληνικό κινητό ή διεθνή αριθμό με κωδικό χώρας.');
      const include = input.includeLink !== false;
      const body = financialText(input.text, 800, 'SMS', true);
      const sms = smsMessage(body, link.url, input.link, include,link.fields,input.caps===true);
      if (sms.problem) fail(sms.problem);
      if (input.preview !== sms.text) fail('Η προεπισκόπηση άλλαξε. Άνοιξε ξανά την αποστολή.');
      // Commit the attempt before calling Bulker. Only an explicit rejection may be retried
      // by the user, and only from the same rejected attempt they reviewed.
      const q = await db.query(
        `INSERT INTO city_crm.office_events AS e(organization_id,kind,target,state,detail)
          VALUES($1,$2,$3,'Αβέβαιο αποτέλεσμα',$4)
          ON CONFLICT (organization_id,kind,target) DO UPDATE SET seq=DEFAULT, state=excluded.state,
            detail=excluded.detail, actor=excluded.actor, charge=NULL, created_at=now()
          WHERE e.state LIKE 'Σφάλμα · %' AND e.seq::text=$5 RETURNING seq::text`,
        [org, kind, id, include ? link.detail : null, retry ? input.retrySeq : null],
      );
      if (!q.rowCount) fail('Η αποστολή έχει ήδη ζητηθεί. Άνοιξε ξανά το ιστορικό.');
      const seq = q.rows[0].seq;
      return { job: { org, op, seq, params: { ...auth, id: seq, to, text:sms.text, coding:sms.coding } } };
    });
    if (!result.job) return json(result.data);
    const { op: operation, org, params, seq } = result.job;
    const raw = await bulker(operation === 'send' ? 'sms' : operation, params);
    if (operation === 'balance') return json(parseBalance(raw));
    const outcome = parseBulker(raw, seq, operation === 'dlr');
    if (outcome.lookupError) return json({ error: outcome.lookupError }, 502);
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
