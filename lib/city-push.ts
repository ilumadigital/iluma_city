import 'server-only';
import { createHash } from 'node:crypto';
import { sendNotification, type PushSubscription } from 'web-push';
import { withCityTenant } from './city-tenant';
import { decryptIntegrationCredentials } from './city-settings-crypto';
import { subscription, type PushKind } from './city-push-fields';
import { readPushTemplates } from './city-push-template-db';
import { renderPush, templateKey } from './city-push-templates';
import { readAgenda, renderAgenda } from './city-agenda';
import { calendarCancellations } from './city-calendar-cancellations';
import { agendaPushes } from './city-agenda-push';
import { athensDay } from './city-live-fields';
import { incomeSource, isLeadEvent, pushFacts, type EventKind } from './city-push-events';

export function pushKey(org: string) {
  return (
    (org === process.env.CITY_FINANCIAL_AUTOMATION_ORG &&
      process.env.CITY_FINANCIAL_AUTOMATION_ACTOR &&
      process.env.CITY_VAPID_PRIVATE &&
      process.env.CITY_VAPID_PUBLIC) ||
    null
  );
}
export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
export async function notify(sub: PushSubscription, kind: PushKind, key: string,
  { title, body, path }: { title: string; body: string; path: string }, ttl?: number) {
  const topic = digest(key).slice(0, 30);
  return sendNotification(sub, JSON.stringify({ title, body, path, tag: topic }), {
    topic,
    TTL: ttl ?? (kind === 'invoice' ? 300 : 1800),
    urgency: 'high',
    timeout: 5000,
    vapidDetails: {
      subject: 'mailto:sales@iluma.gr',
      publicKey: process.env.CITY_VAPID_PUBLIC!,
      privateKey: process.env.CITY_VAPID_PRIVATE!,
    },
  });
}

// Query each recipient under their current RLS context. An event ceases to be eligible
// as soon as the underlying task changes or a payment is reversed, even during retries.
function eventClaims(events: string) {
  return `
 WITH clock AS (SELECT now() AT TIME ZONE 'Europe/Athens' AS local_time),
 device AS (SELECT * FROM city_crm.push_devices WHERE organization_id=$1 AND recipient=$2 AND device=$3 AND secret IS NOT NULL),
 events(kind,ref,due) AS (
   ${events}
 ), eligible AS (
   SELECT kind||':'||ref AS event_key,due FROM events,device
   WHERE due>=device.activated_at AND ($4::boolean OR kind IN ('lead','orange','red','converted','callback','agenda','event'))
 ), candidates AS (
   SELECT e.event_key FROM eligible e LEFT JOIN city_crm.push_delivery d ON d.organization_id=$1
    AND d.recipient=$2 AND d.device=$3 AND d.event_key=e.event_key
   WHERE d.event_key IS NULL OR (d.attempts<5 AND d.retry_at<=now())
   ORDER BY e.due,e.event_key LIMIT 8
 )
 INSERT INTO city_crm.push_delivery AS d(organization_id,recipient,device,event_key,retry_at)
 SELECT $1,$2,$3,event_key,now()+interval '2 minutes' FROM candidates
 ON CONFLICT(organization_id,recipient,device,event_key) DO UPDATE SET attempts=d.attempts+1,
 retry_at=now()+interval '2 minutes'*(d.attempts+1) WHERE d.attempts<5 AND d.retry_at<=now()
 RETURNING event_key,(SELECT secret FROM device) AS secret,attempts`;
}

export const claimSql = eventClaims(`
   SELECT x.kind,l.id::text||coalesce(':'||extract(epoch FROM l.timer_started_at)::text,''),clock_start+x.delay
   FROM city_crm.leads l CROSS JOIN (VALUES
     ('lead',interval '0 hours',interval '16 hours'),
     ('orange',interval '16 hours',interval '22 hours'),
     ('red',interval '22 hours',interval '24 hours')) x(kind,delay,until_age)
   CROSS JOIN LATERAL (SELECT coalesce(l.timer_started_at,l.created_at) AS clock_start) start_time
   WHERE l.organization_id=$1 AND l.deleted_at IS NULL AND l.client_id IS NULL
    AND l.status IN ('to_call','retry') AND clock_start>now()-interval '24 hours' AND clock_start+x.delay<=now() AND now()<clock_start+x.until_age
   UNION ALL SELECT 'callback',f.id::text,f.callback_at AT TIME ZONE 'Europe/Athens'
     FROM city_crm.lead_followups f JOIN city_crm.leads l ON l.organization_id=f.organization_id AND l.id=f.lead_id
     CROSS JOIN clock WHERE f.organization_id=$1 AND f.cancelled_at IS NULL
     AND f.callback_at BETWEEN local_time-interval '30 minutes' AND local_time
     AND l.deleted_at IS NULL AND l.client_id IS NULL AND l.status IN ('to_call','retry')
     AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=$1 AND m.auth_user_id=$2 AND m.role IN ('owner','admin','sales'))
   UNION ALL SELECT 'converted',l.id::text,h.created_at
     FROM city_crm.client_changes h JOIN city_crm.leads l
       ON l.organization_id=h.organization_id AND l.client_id=h.client_id AND l.id::text=h.request_payload->>'lead_id'
     WHERE h.organization_id=$1 AND h.action='link_lead' AND l.deleted_at IS NULL AND h.created_at>=now()-interval '1 day'
   UNION ALL SELECT 'offer',p.id::text,p.resolved_at FROM city_crm.proposals p
     WHERE p.organization_id=$1 AND p.state='accepted' AND p.resolved_at>=now()-interval '1 day'
   UNION ALL SELECT 'deposit',id::text,created_at FROM city_crm.financial_bank_submissions
     WHERE organization_id=$1 AND state='pending' AND created_at>=now()-interval '1 day'
   UNION ALL SELECT 'payment',p.id::text,p.created_at FROM city_crm.financial_payments p
     WHERE p.organization_id=$1 AND p.created_at>=now()-interval '1 day' AND p.reversed_payment_id IS NULL
     AND NOT EXISTS(SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=$1 AND v.reversed_payment_id=p.id)
   UNION ALL SELECT 'receipt',coalesce(batch_id,id)::text,min(created_at) FROM city_crm.invoice_receipts
     WHERE organization_id=$1 AND created_at>=now()-interval '1 day' AND voided_at IS NULL GROUP BY coalesce(batch_id,id)
   UNION ALL SELECT 'invoice',e.target::text||':'||local_time::date,now()
     FROM city_crm.office_events e JOIN city_crm.financial_payments p ON p.organization_id=e.organization_id AND p.id=e.target
     CROSS JOIN clock WHERE e.organization_id=$1 AND e.kind='invoice' AND e.state='open'
     AND p.reversed_payment_id IS NULL AND local_time::time>=time '09:00'
     AND NOT EXISTS(SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=$1 AND v.reversed_payment_id=p.id)
   UNION ALL SELECT 'income',i.id::text,i.created_at ${incomeSource}
`);

// Only timing and opaque references are passed to SQL. No titles or calendar notes are persisted.
export const agendaClaimSql = eventClaims(`
  SELECT kind,ref,due FROM jsonb_to_recordset($5::jsonb) AS a(kind text,ref text,due timestamptz)
  WHERE kind IN ('agenda','event') AND due<=now() AND due>now()-interval '15 minutes'
`);

async function recipientAgenda(recipient: string, org: string) {
  const today = athensDay(new Date());
  const source = await withCityTenant(recipient, org, 'read', (db, id, role) =>
    readAgenda(db, id, role, today.slice(0, 7), today));
  // Google lookups run after the transaction closes, with the same cache and scope as Calendar.
  const { slots } = await renderAgenda(source, calendarCancellations(recipient, org));
  return agendaPushes(slots, Date.now());
}

export async function dispatchPush(actor: string, org: string, scope: 'activity' | 'calendar' = 'activity') {
  if (!pushKey(org)) return;
  const { devices, templates } = await withCityTenant(actor, org, 'finance', async (db, id) => {
    await db.query("SELECT set_config('app.city_push_worker','on',true)");
    const devices = (
      await db.query<{ recipient: string; device: string }>(
        'SELECT recipient,device FROM city_crm.push_devices WHERE organization_id=$1 AND secret IS NOT NULL',
        [id],
      )
    ).rows;
    const templates = new Map((await readPushTemplates(db, id)).map(t => [t.key, t]));
    return { devices, templates };
  });
  const calendars = new Map<string, ReturnType<typeof recipientAgenda>>();
  async function deliver({ recipient, device }: (typeof devices)[number]) {
    const keys = [org, recipient, device];
    if (scope === 'calendar' && !calendars.has(recipient)) calendars.set(recipient, recipientAgenda(recipient, org));
    const agenda = await calendars.get(recipient);
    if (agenda && !agenda.length) return;
    const jobs = await withCityTenant(recipient, org, 'read', async (db, _, role) => {
      const params = [...keys, ['owner', 'admin', 'finance'].includes(role)];
      if (agenda) params.push(JSON.stringify(agenda.map(({kind, ref, due}) => ({kind, ref, due}))));
      return (await db.query<{ event_key: string; secret: string; attempts: number }>(
        agenda ? agendaClaimSql : claimSql, params)).rows;
    });
    await Promise.all(
      jobs.map(async (job) => {
        const sub = subscription(decryptIntegrationCredentials(org, 'push', job.secret));
        if (!sub || digest(sub.endpoint) !== device) return;
        const kind = job.event_key.split(':')[0] as EventKind;
        const item = agenda?.find(e => e.kind + ':' + e.ref === job.event_key);
        const facts = agenda ? item?.facts : await withCityTenant(recipient, org,
          isLeadEvent(kind) ? 'read' : 'finance', (db, id) => pushFacts(db, id, job.event_key));
        if (!facts) return;
        const message = renderPush(kind, facts, templates.get(templateKey(kind, facts)));
        try {
          // A muted event is consumed, so enabling it later won't replay the backlog.
          const ttl = item && Math.floor((item.expires - Date.now()) / 1000);
          if (message && (ttl === undefined || ttl > 0)) await notify(sub, kind, job.event_key, message, ttl);
        } catch (error) {
          if (![404, 410].includes((error as { statusCode: number }).statusCode)) {
            console.warn('CITY_PUSH_RETRY');
            return;
          }
          await withCityTenant(recipient, org, 'read', (db) =>
            db.query(
              'UPDATE city_crm.push_devices SET secret=NULL WHERE organization_id=$1 AND recipient=$2 AND device=$3 AND secret=$4',
              [...keys, job.secret],
            ),
          );
        }
        await withCityTenant(recipient, org, 'read', (db) =>
          db.query(
            'UPDATE city_crm.push_delivery SET retry_at=NULL WHERE organization_id=$1 AND recipient=$2 AND device=$3 AND event_key=$4 AND attempts=$5',
            [...keys, job.event_key, job.attempts],
          ),
        );
      }),
    );
  }
  for (let i = 0; i < devices.length; i += 4)
    await Promise.all(
      devices
        .slice(i, i + 4)
        .map((device) => deliver(device).catch(() => console.warn('CITY_PUSH_DEVICE_UNAVAILABLE'))),
    );
}
