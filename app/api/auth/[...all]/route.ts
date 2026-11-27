import { toNextJsHandler } from "better-auth/next-js";
import { getCityAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Defer configuration until actual HTTP requests so CI can build without
// ever connecting to a database or needing production credentials.
async function handle(request: Request) {
  const { GET, POST } = toNextJsHandler(getCityAuth());
  return request.method === "GET" ? GET(request) : POST(request);
}
export const GET = handle;
export const POST = handle;
