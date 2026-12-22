import 'server-only';
import { randomBytes, createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import { financialText, financialId } from './city-financial-fields';

export function inviteHash(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new CityAccessError(400, 'Έλεγξε τον σύνδεσμο.');
  return createHash('sha256').update(token).digest('hex');
}
export function inviteEmail(raw: unknown) {
  const email = financialText(raw, 254, 'Email', true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) throw new CityAccessError(400, 'Έλεγξε το email.');
  return email;
}

export async function teamOperation(
  db: PoolClient,
  org: string,
  role: string,
  input: Record<string, unknown>,
) {
  const op = input.action;
  if (!['admin', 'owner'].includes(role)) throw new CityAccessError(403, 'Απαιτείται διαχειριστής.');
  if (op === 'notice') {
    const recipient = financialText(input.target, 200, 'Παραλήπτης') || null;
    await db.query('INSERT INTO city_crm.team_notices(organization_id,recipient,body) VALUES($1,$2,$3)', [
      org,
      recipient,
      financialText(input.body, 700, 'Κείμενο', true),
    ]);
    return { ok: true };
  }
  if (op !== 'list' && role !== 'owner') throw new CityAccessError(403, 'Μόνο ο Owner αλλάζει πρόσβαση.');
  if (typeof op !== 'string' || !['invite', 'list', 'role', 'remove', 'revoke'].includes(op))
    throw new CityAccessError(400, 'Άγνωστη ενέργεια.');
  const token = op === 'invite' ? randomBytes(32).toString('hex') : null;
  const target =
    op === 'invite'
      ? inviteEmail(input.email)
      : op === 'list'
        ? null
        : op === 'revoke'
          ? financialId(input.target)
          : financialText(input.target, 200, 'Μέλος', true);
  const protectedUsers = [
    process.env.CITY_FINANCIAL_AUTOMATION_ACTOR,
    process.env.CITY_PAYMENT_PORTAL_ACTOR,
    process.env.CITY_BACKSTAGE_ACTOR,
    process.env.CITY_WEBSITE_LEAD_ACTOR,
  ].filter(Boolean);
  if ((op === 'role' || op === 'remove') && protectedUsers.includes(String(target)))
    throw new CityAccessError(409, 'Λογαριασμός διασύνδεσης. Έλεγξε πρώτα τις ρυθμίσεις server.');
  const {
    rows: [{ data }],
  } = await db.query('SELECT city_crm.team_manage($1,$2,$3,$4,$5) AS data', [
    op,
    target,
    op === 'invite' || op === 'role' ? financialText(input.role, 20, 'Ρόλος', true) : null,
    input.previous ?? null,
    token ? inviteHash(token) : null,
  ]);
  if (!data) throw new CityAccessError(409, 'Η ομάδα έχει αλλάξει. Κάνε ανανέωση.');
  if (op === 'list') {
    const profiles = (
      await db.query('SELECT user_id,display_name FROM city_crm.work_profiles WHERE organization_id=$1', [
        org,
      ])
    ).rows;
    for (const m of data.members) {
      m.name = profiles.find((p) => p.user_id === m.user)?.display_name;
      m.protected = m.user === data.actor || m.role === 'owner' || protectedUsers.includes(m.user);
    }
  }
  return token ? { ...data, token } : data;
}

export async function notices(db: PoolClient, org: string, user: string, unread: boolean) {
  const { rows } = await db.query(
    `WITH feed AS (
 SELECT 'post:'||n.id AS id,n.body AS title,coalesce(p.display_name,'Διαχείριση') AS label,n.created_at AS at,NULL::text AS path
 FROM city_crm.team_notices n LEFT JOIN city_crm.work_profiles p ON p.organization_id=n.organization_id AND p.user_id=n.author
 WHERE n.organization_id=$1 AND n.created_at>now()-interval '90 days'
 UNION ALL
 SELECT 'work:'||w.id||':'||w.version,w.title,'Ανάθεση · '||w.stage,w.changed_at,'/'||w.kind
 FROM city_crm.work_items w WHERE w.organization_id=$1 AND w.assignee=$2 AND w.kind<>'callbacks' AND NOT w.archived
 AND w.changed_at>now()-interval '90 days'
 UNION ALL
 SELECT 'due:'||w.id||':'||w.version,w.title,'Εκπρόθεσμο · '||w.stage,w.due_at AT TIME ZONE 'Europe/Athens','/'||w.kind
 FROM city_crm.work_items w WHERE w.organization_id=$1 AND w.assignee=$2 AND w.kind<>'callbacks' AND NOT w.archived
 AND w.due_at<now() AT TIME ZONE 'Europe/Athens' AND w.stage NOT IN ('Επικοινωνήσαμε','Κλειστή','Ολοκληρώθηκε','Παραδόθηκε','Χαμένο')
 AND (w.kind<>'calendar' OR w.stage='Ραντεβού')
 UNION ALL
 SELECT 'proposal:'||id,title,CASE WHEN state='accepted' THEN 'Αποδοχή προσφοράς' ELSE 'Απόρριψη προσφοράς' END,resolved_at,'/proposals#offer-'||id
 FROM city_crm.proposals WHERE organization_id=$1 AND state IN ('accepted','rejected') AND resolved_at>now()-interval '90 days'
 UNION ALL
 SELECT 'bank:'||id,'Κατάθεση προς έλεγχο','Καταθέσεις',created_at,'/bank-transfers#bank-'||id
 FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND state='pending'
 UNION ALL
 SELECT 'mail:'||id,'Έλεγξε το ιστορικό αποστολών','Αποτυχία οικονομικού email',created_at,'/settings'
 FROM city_crm.financial_email_queue WHERE organization_id=$1 AND finished_as='failed' AND created_at>now()-interval '90 days'
 AND EXISTS(SELECT 1 FROM city_crm.members WHERE organization_id=$1 AND auth_user_id=$2 AND role IN ('owner','admin'))
 ), inbox AS (
 SELECT f.*,r.notice IS NOT NULL AS seen FROM feed f LEFT JOIN city_crm.notice_reads r
 ON r.organization_id=$1 AND r.recipient=$2 AND r.notice=f.id)
 SELECT *,count(*) FILTER(WHERE NOT seen) OVER()::int AS unread_count FROM inbox
 WHERE NOT $3::boolean OR NOT seen ORDER BY seen,at DESC,id LIMIT 50`,
    [org, user, unread],
  );
  return { items: rows, unread: rows[0]?.unread_count ?? 0 };
}

export async function markRead(db: PoolClient, org: string, input: unknown) {
  if (
    !Array.isArray(input) ||
    input.length > 50 ||
    input.some(
      (id) => typeof id !== 'string' || !/^(post|work|due|proposal|bank|mail):[a-f0-9-]{36}(:[0-9]+)?$/.test(id),
    )
  )
    throw new CityAccessError(400, 'Έλεγξε τις ειδοποιήσεις.');
  await db.query(
    'INSERT INTO city_crm.notice_reads(organization_id,notice) SELECT $1,x FROM unnest($2::text[]) x ON CONFLICT DO NOTHING',
    [org, input],
  );
  return { ok: true };
}
