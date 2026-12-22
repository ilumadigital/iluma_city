import 'server-only';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import { templateIssue, type PushTemplate, type TemplateKey } from './city-push-templates';

const columns = 'template_key AS key,title,body,enabled,version';

export async function readPushTemplates(db: PoolClient, org: string, key?: TemplateKey) {
  const { rows } = await db.query<PushTemplate>(
    'SELECT ' + columns + ' FROM city_crm.push_templates WHERE organization_id=$1 AND ($2::text IS NULL OR template_key=$2)',
    [org, key ?? null],
  );
  return rows;
}

export function checkedTemplate(input: unknown): PushTemplate {
  const value = input as PushTemplate;
  const error = templateIssue(value);
  if (error) throw new CityAccessError(400, error);
  const { key, enabled, title, body, version } = value;
  return { key, enabled, title: title.trim(), body: body.trim(), version };
}

export async function savePushTemplate(db: PoolClient, org: string, input: unknown) {
  const t = checkedTemplate(input);
  const params = [org, t.key, t.title, t.body, t.enabled];
  const { rows: [saved] } = t.version === 0
    ? await db.query<PushTemplate>(
        'INSERT INTO city_crm.push_templates(organization_id,template_key,title,body,enabled) ' +
        'VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING ' + columns, params)
    : await db.query<PushTemplate>(
        "UPDATE city_crm.push_templates SET title=$3,body=$4,enabled=$5,version=version+1," +
        "updated_at=now(),updated_by=current_setting('app.city_user_id') " +
        'WHERE organization_id=$1 AND template_key=$2 AND version=$6 RETURNING ' + columns,
        [...params, t.version]);
  if (!saved) throw new CityAccessError(409, 'Το πρότυπο άλλαξε σε άλλη συσκευή. Φόρτωσε την τελευταία έκδοση.');
  return saved;
}
