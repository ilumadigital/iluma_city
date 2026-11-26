import { getCityDb } from "@/lib/city-db";
import { authorizeCity as authorize, cityJson as respond, validCityOrigin as validOrigin, parseCityJson as parseJson } from "@/lib/city-api-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const statuses = new Set(["new", "contacted", "qualified", "won", "lost"]);
const sources = new Set(["manual", "referral", "website", "csv"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    const { actor, failure } = await authorize(request, false);
    if (failure) return failure;
    const result = await getCityDb().query(
      "SELECT id,name,city,phone,source,status,version,created_at,updated_at " +
      "FROM city_leads WHERE organization_id=$1 ORDER BY updated_at DESC,id DESC LIMIT 100",
      [actor!.organizationId]
    );
    return respond({ leads: result.rows });
  } catch {
    console.error("CITY Leads GET failed (details omitted).");
    return respond({ error: "Leads unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  if (!validOrigin(request)) return respond({ error: "Invalid request origin" }, 403);
  try {
    const { actor, failure } = await authorize(request, true);
    if (failure) return failure;
    const body = await parseJson(request);
    if (!body) return respond({ error: "Expected small JSON body" }, 400);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const source = typeof body.source === "string" ? body.source : "manual";
    if (name.length < 1 || name.length > 150 || city.length > 100 ||
        phone.length > 60 || !sources.has(source)) {
      return respond({ error: "Invalid lead details" }, 400);
    }
    const db = getCityDb();
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const saved = await client.query(
        "INSERT INTO city_leads(organization_id,name,city,phone,source,created_by,updated_by) " +
        "VALUES($1,$2,$3,$4,$5,$6,$6) " +
        "RETURNING id,name,city,phone,source,status,version,created_at,updated_at",
        [actor!.organizationId, name, city, phone, source, actor!.userId]
      );
      await client.query(
        "INSERT INTO city_audit_events(organization_id,actor_user_id,entity_type,entity_id,action) " +
        "VALUES($1,$2,'lead',$3,'create')",
        [actor!.organizationId, actor!.userId, saved.rows[0].id]
      );
      await client.query("COMMIT");
      return respond({ lead: saved.rows[0] }, 201);
    } catch {
      await client.query("ROLLBACK");
      throw new Error("Lead transaction failed");
    } finally {
      client.release();
    }
  } catch {
    console.error("CITY Leads POST failed (details omitted).");
    return respond({ error: "Could not save lead" }, 503);
  }
}

export async function PATCH(request: Request) {
  if (!validOrigin(request)) return respond({ error: "Invalid request origin" }, 403);
  try {
    const { actor, failure } = await authorize(request, true);
    if (failure) return failure;
    const body = await parseJson(request);
    if (!body) return respond({ error: "Expected small JSON body" }, 400);
    const id = typeof body.id === "string" ? body.id : "";
    const status = typeof body.status === "string" ? body.status : "";
    const version = body.version;
    if (!uuidPattern.test(id) || !statuses.has(status) ||
        !Number.isSafeInteger(version) || (version as number) < 1) {
      return respond({ error: "Invalid lead update" }, 400);
    }
    const db = getCityDb();
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const saved = await client.query(
        "UPDATE city_leads SET status=$1,version=version+1,updated_by=$2,updated_at=now() " +
        "WHERE id=$3 AND organization_id=$4 AND version=$5 " +
        "RETURNING id,name,city,phone,source,status,version,created_at,updated_at",
        [status, actor!.userId, id, actor!.organizationId, version]
      );
      if (!saved.rowCount) {
        await client.query("ROLLBACK");
        return respond({ error: "Lead not found or modified by another user; reload" }, 409);
      }
      await client.query(
        "INSERT INTO city_audit_events(organization_id,actor_user_id,entity_type,entity_id,action,metadata) " +
        "VALUES($1,$2,'lead',$3,'status_change',jsonb_build_object('status',$4))",
        [actor!.organizationId, actor!.userId, id, status]
      );
      await client.query("COMMIT");
      return respond({ lead: saved.rows[0] });
    } catch {
      await client.query("ROLLBACK");
      throw new Error("Lead transaction failed");
    } finally {
      client.release();
    }
  } catch {
    console.error("CITY Leads PATCH failed (details omitted).");
    return respond({ error: "Could not update lead" }, 503);
  }
}
