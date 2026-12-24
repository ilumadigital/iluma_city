import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { CityAccessError, withCityTenant } from './city-tenant';
import { controlState } from './city-automation';
import { financialId } from './city-financial-fields';
import {
  encryptIntegrationCredentials as encrypt,
  decryptIntegrationCredentials as decrypt,
} from './city-settings-crypto';
import { financialDeliveryConfig, sendFinancialEmail } from './city-financial-mail';
import { renderBrandedFinancialEmail } from './city-financial-email-template';
import { fillTemplate, privateLink } from './city-message-templates';
import { listProposals } from './city-proposals';
import { encoding, gsmLimit, bulker, parseBulker } from './city-bulker';
import { shortenFinancialLinks } from './city-sms-links';
import { shortenPublicLinks, saveMessageLinks } from './city-public-sms';
import { paymentPortalConfig } from './city-payment-links';
import {
  type Channel,
  type Draft,
  type Person,
  type Preview,
  type Sample,
  personalized,
  address,
} from './city-message-fields';

const fail = (msg: string): never => {
  throw new CityAccessError(409, msg);
};
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function branded(subject: string, body: string) {
  return renderBrandedFinancialEmail({
    subject,
    headline: subject,
    preheader: body.slice(0, 100),
    greeting: '',
    message: body,
    closing_note: 'Είμαστε στη διάθεσή σας.',
    issuer_contact: 'sales@iluma.gr',
  });
}
function readDraft(raw: Draft) {
  if (
    !raw ||
    !['sms', 'email'].includes(raw.channel) ||
    !['clients', 'leads', 'all', 'single'].includes(raw.audience)
  )
    fail('Έλεγξε τον τρόπο αποστολής και την ομάδα.');
  if (
    typeof raw.body !== 'string' ||
    !raw.body.trim() ||
    raw.body.includes('\0') ||
    raw.body.length > 4000
  )
    fail('Έλεγξε το κείμενο.');
  if (
    raw.channel === 'email' &&
    (typeof raw.subject !== 'string' ||
      !raw.subject.trim() ||
      raw.subject.length > 160 ||
      /[\r\n\0]/.test(raw.subject))
  )
    fail('Έλεγξε το θέμα.');
  if (raw.audience === 'single') {
    if (
      !['client', 'lead'].includes(String(raw.source)) ||
      typeof raw.address !== 'string' ||
      !address(raw.channel, raw.address)
    )
      fail('Συμπλήρωσε έγκυρο παραλήπτη.');
    financialId(raw.id);
  }
  try {
    raw = fillTemplate({ ...raw, subject: raw.channel==='sms' ? '' : raw.subject, compact: raw.compact !== false });
  } catch(e) {
    fail(e instanceof Error ? e.message : 'Έλεγξε τα πεδία του προτύπου.');
  }
  if (
    /[{}]/u.test(
      (raw.subject + ' ' + raw.body).replace(/\{(?:name|company|όνομα|email|phone)\}/giu, ''),
    )
  )
    fail('Χρησιμοποίησε τις διαθέσιμες μεταβλητές.');
  return raw;
}
async function people(db: PoolClient, org: string, source?: string, id?: string) {
  const params = [org, id ?? null];
  const rows: Person[] = [];
  if (source !== 'lead')
    rows.push(
      ...(
        await db.query<Person>(
          `SELECT 'client' AS source,c.id,c.name,coalesce(nullif(c.trade_name,''),c.name) AS company,c.email,c.phone
 FROM city_crm.clients c WHERE c.organization_id=$1 AND c.deleted_at IS NULL AND ($2::uuid IS NULL OR c.id=$2) ORDER BY c.id`,
          params,
        )
      ).rows,
    );
  if (source !== 'client')
    rows.push(
      ...(
        await db.query<Person>(
          `SELECT 'lead' AS source,l.id,l.company_name AS company,
 coalesce(nullif(w.details->>'fullName',''),l.company_name) AS name,coalesce(l.email,w.details->>'email') AS email,l.phone
 FROM city_crm.leads l LEFT JOIN city_crm.website_lead_submissions w ON (w.organization_id,w.lead_id)=(l.organization_id,l.id)
 WHERE l.organization_id=$1 AND l.deleted_at IS NULL AND l.status NOT IN ('lost','qualified') AND l.client_id IS NULL
 AND ($2::uuid IS NULL OR l.id=$2) ORDER BY l.id`,
          params,
        )
      ).rows,
    );
  return rows;
}
async function delivery(db: PoolClient, org: string, channel: Channel) {
  if (process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED === 'true' || (await controlState(db, org)).paused)
    return { issue: 'Οι αποστολές είναι σε παύση.' };
  if (channel === 'email') {
    const email = financialDeliveryConfig();
    return email?.mode === 'live'
      ? { email, issue: '' }
      : { issue: 'Δεν έχει ενεργοποιηθεί η κανονική αποστολή email.' };
  }
  const s =
    (
      await db.query(
        'SELECT enabled,sms_secret,sender FROM city_crm.office_settings WHERE organization_id=$1',
        [org],
      )
    ).rows[0] ?? {};
  const managed =
    org === process.env.CITY_FINANCIAL_AUTOMATION_ORG ? process.env.CITY_BULKER_AUTH_KEY?.trim() : '';
  const key = managed || (s.sms_secret ? String(decrypt(org, 'bulker', s.sms_secret).key) : '');
  if (!key || !(s.enabled === true || (managed && !s.sender && !s.sms_secret)))
    return { issue: 'Έλεγξε τη σύνδεση και την ενεργοποίηση SMS στις ρυθμίσεις Bulker.' };
  return { key, issue: '' };
}
type Row = Sample & { source: Person['source']; target: string; original: string };
export async function planMessages(db: PoolClient, org: string, raw: Draft) {
  const draft = readDraft(raw);
  const { channel, audience } = draft;
  const single = audience === 'single';
  if (draft.template === 'offer' && (raw.subject+' '+raw.body).includes('{offer_link}')) {
    const offers = await listProposals(db,org,draft.id!);
    if (!offers.some(p=>p.active && p.link && p.link===draft.values?.offer_link))
      fail('Επίλεξε ενεργή προσφορά του συγκεκριμένου πελάτη.');
  }
  const rows = await people(
    db,
    org,
    single ? draft.source : audience === 'all' ? undefined : audience === 'leads' ? 'lead' : 'client',
    single ? draft.id : undefined,
  );
  const denied = new Set(
    (
      await db.query('SELECT destination FROM city_crm.message_blocks WHERE organization_id=$1', [org])
    ).rows.map((r) => r.destination),
  );
  const recipients = new Map<string, Row>();
  let skipped = 0,
    blocked = 0,
    duplicates = 0,
    parts = 0;
  const links = new Map<string, string>();
  const config = paymentPortalConfig();
  for (const p of rows) {
    const original = address(channel, channel === 'sms' ? p.phone : p.email);
    const to = single ? address(channel, draft.address) : original;
    if (!to) {
      skipped++;
      continue;
    }
    if ([to, address('sms', p.phone), address('email', p.email)].some((v) => v && denied.has(v))) {
      blocked++;
      continue;
    }
    if (recipients.has(to)) {
      duplicates++;
      continue;
    }
    const value = personalized(draft, p, (token) => {
      fail('Λείπει η τιμή {' + token + '} για την επαφή «' + p.name + '». Διόρθωσε το μήνυμα.');
    });
    if (!single && privateLink(value.subject + ' ' + value.body, config?.origin.host))
      fail('Οι προσωπικοί σύνδεσμοι Meet, προσφοράς ή πληρωμής επιτρέπονται μόνο σε ατομική αποστολή.');
    if (channel === 'sms' && config?.org === org) {
      value.body = await shortenFinancialLinks(db, config, value.body, links);
      value.body = await shortenPublicLinks(db, config, value.body, links);
    }
    if (channel==='sms') {
      const meter=encoding(value.body);
      if (meter.coding!=='0')
        fail('Το SMS για «'+p.name+'» έχει χαρακτήρες εκτός GSM-7. Ενεργοποίησε τα κεφαλαία ή αφαίρεσε ειδικούς χαρακτήρες.');
      if (meter.length>gsmLimit)
        fail('Το SMS για «'+p.name+'» έχει '+meter.length+' / '+gsmLimit+' θέσεις GSM-7. Μείωσέ το κατά '+(meter.length-gsmLimit)+'.');
      value.parts=meter.parts;
    }
    if (!value.body || (channel === 'email' && !value.subject)) {
      skipped++;
      continue;
    }
    if (value.body.length > 4000 || value.subject.length > 200)
      fail('Το εξατομικευμένο κείμενο υπερβαίνει το όριο. Μείωσέ το και δοκίμασε ξανά.');
    parts += value.parts;
    recipients.set(to, {
      source: p.source,
      target: p.id,
      name: p.name,
      address: to,
      original: hash(p),
      ...value,
    });
  }
  const list = [...recipients.values()];
  const sample = list
    .slice(0, 5)
    .map(({ name, address, subject, body, parts }) => ({ name, address, subject, body, parts }));
  const issue = !list.length
    ? 'Δεν υπάρχουν διαθέσιμοι παραλήπτες.'
    : (await delivery(db, org, channel)).issue;
  const preview: Preview = {
    count: list.length,
    skipped,
    blocked,
    duplicates,
    parts,
    sample,
    issue,
    digest: hash([org, channel, audience, list]),
    // Preview uses the packaged agency asset even if remote images are blocked.
    html:
      channel === 'email'
        ? sample.map(({ subject, body }) =>
            branded(subject, body).replace(
              'src="https://iluma.gr/assets/images/ilumadigitalagencyblk.png"',
              'src="/iluma-agency.png"',
            ),
          )
        : undefined,
  };
  return { preview, list, links };
}
export async function queueMessages(
  db: PoolClient,
  org: string,
  actor: string,
  raw: Draft,
  key: string,
  digest: string,
) {
  financialId(key);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [org + ':outbound:' + key]);
  const prior = (
    await db.query('SELECT actor,digest FROM city_crm.message_batches WHERE organization_id=$1 AND id=$2', [
      org,
      key,
    ])
  ).rows[0];
  if (prior) {
    if (prior.actor !== actor || prior.digest !== digest) fail('Η εντολή χρησιμοποιήθηκε ήδη.');
    return;
  }
  const { preview, list, links } = await planMessages(db, org, raw);
  if (preview.issue) fail(preview.issue);
  if (preview.digest !== digest) fail('Άλλαξαν τα στοιχεία. Έλεγξε ξανά την προεπισκόπηση.');
  await db.query(
    'INSERT INTO city_crm.message_batches(organization_id,id,channel,audience,digest) VALUES ($1,$2,$3,$4,$5)',
    [org, key, raw.channel, raw.audience, digest],
  );
  await saveMessageLinks(db, org, links);
  for (let i = 0; i < list.length; i += 250) {
    const values = list.slice(i, i + 250).map(({ source, target, address, subject, body, original }) => ({
      source,
      target,
      address,
      payload: encrypt(org, 'message', { subject, body, original }),
    }));
    await db.query(
      `INSERT INTO city_crm.message_queue(organization_id,batch,source,target,address,payload)
    SELECT $1,$2,q.* FROM jsonb_to_recordset($3) AS q(source text,target uuid,address text,payload text)`,
      [org, key, JSON.stringify(values)],
    );
  }
}
export async function messageReport(db: PoolClient, org: string, id?: string) {
  return (
    await db.query(
      `WITH recent AS (
 SELECT * FROM city_crm.message_batches WHERE organization_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at DESC LIMIT 25)
 SELECT b.id,b.channel,b.audience,b.created_at,count(*)::int total,
 count(*) filter(where q.state='accepted')::int accepted,
 count(*) filter(where q.state='queued' OR (q.state='sending' AND q.changed_at>now()-interval '2 minutes'))::int pending,
 count(*) filter(where q.state='failed')::int failed,
 count(*) filter(where q.state='unknown' OR (q.state='sending' AND q.changed_at<=now()-interval '2 minutes'))::int unknown,
 count(*) filter(where q.state IN ('skipped','cancelled'))::int skipped,
 max(q.detail) filter(where q.state IN ('failed','skipped','unknown')) reason
 FROM recent b JOIN city_crm.message_queue q ON q.organization_id=b.organization_id AND q.batch=b.id
 GROUP BY b.id,b.channel,b.audience,b.created_at ORDER BY b.created_at DESC`,
      [org, id ?? null],
    )
  ).rows;
}

export function requireSender(role: string) {
  if (!['owner', 'admin'].includes(role)) throw new CityAccessError(403, 'Η αποστολή απαιτεί διαχειριστή.');
}
export async function stopMessages(db: PoolClient, org: string, id: string) {
  await db.query('UPDATE city_crm.message_batches SET finished=true WHERE organization_id=$1 AND id=$2', [
    org,
    id,
  ]);
  await db.query(
    `UPDATE city_crm.message_queue SET state='cancelled',payload=NULL,changed_at=now()
 WHERE organization_id=$1 AND batch=$2 AND state='queued'`,
    [org, id],
  );
}
async function claim(db: PoolClient, org: string, actor: string, batch: string) {
  const {
    rows: [b],
  } = await db.query(
    `SELECT channel,audience FROM city_crm.message_batches
   WHERE organization_id=$1 AND actor=$2 AND id=$3 AND NOT finished FOR UPDATE`,
    [org, actor, batch],
  );
  if (!b) return;
  // At most one outstanding attempt per batch. A timeout is not permission to resend.
  await db.query(
    `UPDATE city_crm.message_queue SET state='unknown',detail='Δεν επιβεβαιώθηκε το αποτέλεσμα'
 WHERE organization_id=$1 AND batch=$2 AND state='sending' AND changed_at<now()-interval '2 minutes'`,
    [org, batch],
  );
  if (
    (
      await db.query(
        "SELECT 1 FROM city_crm.message_queue WHERE organization_id=$1 AND batch=$2 AND state='sending' LIMIT 1",
        [org, batch],
      )
    ).rowCount
  )
    return;
  const {
    rows: [job],
  } = await db.query(
    `SELECT id,source,target,seq::text AS ref,address,payload FROM city_crm.message_queue
 WHERE organization_id=$1 AND batch=$2 AND state='queued' ORDER BY seq LIMIT 1 FOR UPDATE`,
    [org, batch],
  );
  if (!job) {
    await db.query('UPDATE city_crm.message_batches SET finished=true WHERE organization_id=$1 AND id=$2', [
      org,
      batch,
    ]);
    return;
  }
  const sender = await delivery(db, org, b.channel);
  if (sender.issue) return;
  const data = decrypt(org, 'message', job.payload);
  const [p] = await people(db, org, job.source, job.target);
  const destinations = p ? [job.address, address('sms', p.phone), address('email', p.email)] : [];
  const blocked = await db.query(
    'SELECT 1 FROM city_crm.message_blocks WHERE organization_id=$1 AND destination=ANY($2::text[])',
    [org, destinations],
  );
  if (!p || blocked.rowCount || hash(p) !== data.original) {
    await db.query(
      `UPDATE city_crm.message_queue SET state='skipped',payload=NULL,changed_at=now(),detail='Αλλαγή ή αποκλεισμός παραλήπτη'
     WHERE organization_id=$1 AND id=$2`,
      [org, job.id],
    );
    return { skip: true } as const;
  }
  await db.query(
    "UPDATE city_crm.message_queue SET state='sending',payload=NULL,changed_at=now() WHERE organization_id=$1 AND id=$2",
    [org, job.id],
  );
  return {
    skip: false,
    sender,
    job,
    channel: b.channel as Channel,
    single: b.audience === 'single',
    body: String(data.body),
    subject: String(data.subject),
  } as const;
}
export async function drainMessages(actor: string, org: string, batch: string, limit = 20) {
  const run = <T>(fn: (db: PoolClient) => Promise<T>) =>
    withCityTenant(actor, org, 'write', (db, _, role) => {
      requireSender(role);
      return fn(db);
    });
  const until = Date.now() + 22000;
  for (let i = 0; i < limit && Date.now() < until; i++) {
    const item = await run((db) => claim(db, org, actor, batch));
    if (!item) return;
    if (item.skip) continue;
    const { job, sender, body, subject, channel } = item;
    let state = 'unknown',
      detail = 'Δεν επιβεβαιώθηκε το αποτέλεσμα';
    if (channel === 'sms' && sender.key) {
      const result = parseBulker(
        await bulker('sms', {
          auth_key: sender.key,
          id: job.ref,
          to: job.address,
          text: body,
          coding: encoding(body).coding,
        }),
        job.ref,
      );
      detail = result.state;
      if (result.state === 'Αποδοχή από πάροχο') state = 'accepted';
      else if (result.state.startsWith('Σφάλμα')) state = 'failed';
    } else if (channel === 'email' && sender.email?.mode === 'live') {
      const envelope = {
        from: sender.email.from,
        to: [job.address],
        reply_to: 'sales@iluma.gr',
        subject,
        html: branded(subject, body),
        text: body + '\n\nΗ ομάδα της ILUMA · sales@iluma.gr',
      };
      const result = await sendFinancialEmail(
        org,
        { envelope, kind: 'proforma', jobId: job.id, pdf: Buffer.alloc(0) },
        sender.email.apiKey,
      );
      if (result.ok) {
        state = 'accepted';
        detail = result.providerId;
      } else if (!result.retry || result.error === 'provider_http_429') {
        state = 'failed';
        detail = result.error;
      }
    }
    await run(async (db) => {
      await db.query(
        "UPDATE city_crm.message_queue SET state=$3,detail=$4,changed_at=now() WHERE organization_id=$1 AND id=$2 AND state='sending'",
        [org, job.id, state, detail],
      );
      if (item.single && state === 'accepted' && job.source === 'lead') {
        await db.query(
          `INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
       SELECT $1,id,$2,'message',$3,$4,$5 FROM city_crm.leads WHERE organization_id=$1 AND id=$6 AND deleted_at IS NULL`,
          [
            org,
            actor,
            channel,
            channel === 'sms' ? 'Στάλθηκε SMS' : 'Στάλθηκε email',
            'direct-' + job.id,
            job.target,
          ],
        );
      }
    });
    if (item.single) continue;
    await new Promise((resolve) => setTimeout(resolve, 650));
  }
}
export async function resumeMessages(worker: string, org: string) {
  const jobs = await withCityTenant(
    worker,
    org,
    'finance',
    async (db) =>
      (
        await db.query(
          `SELECT id,actor FROM city_crm.message_batches WHERE organization_id=$1 AND NOT finished ORDER BY random() LIMIT 4`,
          [org],
        )
      ).rows,
  );
  for (const job of jobs) {
    try {
      await drainMessages(job.actor, org, job.id, 8);
    } catch {
      console.warn('CITY_MESSAGES_BATCH_PAUSED');
    }
  }
}
