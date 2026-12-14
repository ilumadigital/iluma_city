import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { leadRows } from './city-lead-import';

export async function insertLeadBatch(
  db: PoolClient,
  org: string,
  actor: string,
  records: ReturnType<typeof leadRows>,
) {
  let added = 0;
  for (const { name, city, phone, source } of records) {
    const digits = phone.replace(/\D/g, '');
    const key =
      'csv-' +
      createHash('sha256')
        .update(JSON.stringify([name.toLowerCase(), city.toLowerCase(), digits]))
        .digest('hex');
    const row = await db.query(
      `INSERT INTO city_crm.leads(organization_id,company_name,city,phone,source,idempotency_key)
    SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS(
      SELECT 1 FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL AND lower(company_name)=lower($2)
      AND lower(coalesce(city,''))=lower($3) AND regexp_replace(coalesce(phone,''),'[^0-9]','','g')=$7)
    ON CONFLICT(organization_id,idempotency_key) DO NOTHING RETURNING id`,
      [org, name, city, phone, source || 'CSV', key, digits],
    );
    if (row.rowCount) {
      await db.query(
        "INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,note,idempotency_key) VALUES($1,$2,$3,'note','Εισαγωγή CSV',$4)",
        [org, row.rows[0].id, actor, key],
      );
      added++;
    }
  }
  return { added, skipped: records.length - added };
}
