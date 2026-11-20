import { NextResponse } from "next/server";
import { getCityAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Example of a REAL server-side protection boundary for future CITY APIs.
// No CRM data is returned unless an authenticated session has 2FA enabled.
// Future endpoints must also enforce organization membership + RBAC on the server.
export async function GET(request: Request) {
  const session = await getCityAuth().api.getSession({ headers: request.headers });
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  if (session.user.twoFactorEnabled !== true) {
    return NextResponse.json({ error: "2FA enrollment required" }, { status: 403 });
  }
  return NextResponse.json(
    { user: { id: session.user.id, name: session.user.name, email: session.user.email } },
    { headers: { "Cache-Control": "no-store" } }
  );
}
