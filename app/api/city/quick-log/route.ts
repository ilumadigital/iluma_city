import { getCityDb } from "@/lib/city-db";
import {
  authorizeCity, cityJson, validCityOrigin, parseCityJson,
} from "@/lib/city-api-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const outcomes = new Set(["booked", "email_sent", "no_answer", "follow_up"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  try {
    const { actor, failure } = await authorizeCity(request, false);
    if (failure) return failure;
    const result = await getCityDb().query(
      "SELECT a.id, a.lead_id, l.name AS lead_name, a.outcome, a.note, a.occurred_at " +
      "FROM city_lead_activities a " +
      "JOIN city_leads l ON l.id=a.lead_id AND l.organization_id=a.organization_id " +
      "WHERE a.organization_id=$1 ORDER BY a.occurred_at DESC, a.id DESC LIMIT 100",
      [actor!.organizationId]
    );
    return cityJson({ activities: result.rows });
  } catch {
    console.error("CITY Quick Log GET failed (details omitted).");
    return cityJson({ error: "Activities unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  if (!validCityOrigin(request)) return cityJson({ error: "Invalid request origin" }, 403);
  try {
    const { actor, failure } = await authorizeCity(request, true);
    if (failure) return failure;
    const body = await parseCityJson(request);
    if (!body) return cityJson({ error: "Expected small JSON body" }, 400);
    const leadId = typeof body.leadId === "string" ? body.leadId : "";
    const outcome = typeof body.outcome === "string" ? body.outcome : "";
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (!uuidPattern.test(leadId) || !outcomes.has(outcome) || note.length > 2000) {
      return cityJson({ error: "Invalid activity details" }, 400);
    }
    // The SQL reads its organization from authorized membership, never from a request body.
    // INSERT SELECT prevents any cross-tenant lead reference; FK enforces it too.
    const result = await getCityDb().query(
      "INSERT INTO city_lead_activities (organization_id, lead_id, actor_user_id, outcome, note) " +
      "SELECT l.organization_id, l.id, $1, $2, $3 FROM city_leads l " +
      "WHERE l.organization_id=$4 AND l.id=$5 " +
      "RETURNING id, lead_id, outcome, note, occurred_at",
      [actor!.userId, outcome, note, actor!.organizationId, leadId]
    );
    if (result.rowCount !== 1) return cityJson({ error: "Lead not found" }, 404);
    return cityJson({ activity: result.rows[0] }, 201);
  } catch {
    console.error("CITY Quick Log POST failed (details omitted).");
    return cityJson({ error: "Activity was not saved" }, 503);
  }
}
