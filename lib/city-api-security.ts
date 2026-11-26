import { NextResponse } from "next/server";
import { getCityAuth } from "@/lib/auth";
import { getCityDb } from "@/lib/city-db";

export type CityActor = {
  userId: string;
  organizationId: string;
  role: "owner" | "admin" | "viewer";
};

export function cityJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function authorizeCity(request: Request, write: boolean):
  Promise<{ actor?: CityActor; failure?: NextResponse }> {
  const session = await getCityAuth().api.getSession({ headers: request.headers });
  if (!session) return { failure: cityJson({ error: "Login required" }, 401) };
  if (session.user.twoFactorEnabled !== true) {
    return { failure: cityJson({ error: "2FA required" }, 403) };
  }
  const rows = await getCityDb().query(
    "SELECT m.organization_id, m.role FROM city_organization_members m " +
    "JOIN city_organizations o ON o.id=m.organization_id " +
    "WHERE m.user_id=$1 AND o.slug='iluma'",
    [session.user.id]
  );
  if (rows.rowCount !== 1) {
    return { failure: cityJson({ error: "CITY membership required" }, 403) };
  }
  const member = rows.rows[0] as { organization_id: string; role: string };
  if (!["owner", "admin", "viewer"].includes(member.role)) {
    return { failure: cityJson({ error: "Unrecognized CITY role" }, 403) };
  }
  if (write && !["owner", "admin"].includes(member.role)) {
    return { failure: cityJson({ error: "Insufficient permissions" }, 403) };
  }
  return { actor: {
    userId: session.user.id,
    organizationId: member.organization_id,
    role: member.role as CityActor["role"],
  } };
}

export function validCityOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const expected = process.env.BETTER_AUTH_URL;
  return !!origin && !!expected && origin === expected;
}

export async function parseCityJson(request: Request): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) return null;
  const size = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isSafeInteger(size) || size > 8192) return null;
  let raw: string;
  try { raw = await request.text(); } catch { return null; }
  if (raw.length > 8192) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return data as Record<string, unknown>;
    }
  } catch { /* bad body */ }
  return null;
}
