// Better Auth CLI entry point. Only run against a SEPARATE CITY PostgreSQL DB.
// All required environment values must be present before invoking the CLI.
import { getCityAuth } from "../lib/auth";

export const auth = getCityAuth();
