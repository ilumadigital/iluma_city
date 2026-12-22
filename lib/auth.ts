import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { proofCookie, proofRemaining } from "./city-login-proof.ts";
import { verifyTurnstile } from "./city-turnstile.ts";
import { betterAuth } from "better-auth";
import { admin, twoFactor } from "better-auth/plugins";
import { Pool } from "pg";

function envConfig() {
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error("CITY auth is disabled until BETTER_AUTH_SECRET has at least 32 characters.");
  }
  const dbString = process.env.CITY_DATABASE_URL ?? "";
  let database: URL;
  try {
    database = new URL(dbString);
  } catch {
    throw new Error("CITY_DATABASE_URL must point to a separate PostgreSQL database.");
  }
  if (!["postgres:", "postgresql:"].includes(database.protocol) ||
      !/^iluma_city(?:_[a-z0-9]+)?$/.test(database.pathname.slice(1))) {
    throw new Error("Refusing to connect CITY authentication to a non-CITY database.");
  }
  const baseURL = process.env.BETTER_AUTH_URL ?? "";
  let parsed: URL;
  try {
    parsed = new URL(baseURL);
  } catch {
    throw new Error("BETTER_AUTH_URL must be set to the CITY origin.");
  }
  const isLocal = ["localhost", "127.0.0.1"].includes(parsed.hostname);
  if ((parsed.protocol !== "https:" && !(isLocal && parsed.protocol === "http:")) ||
      parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("CITY auth requires HTTPS, except for local loopback development.");
  }
  return { secret, dbString, baseURL: parsed.origin };
}

function createCityAuth() {
  const config = envConfig();
  const entry = proofCookie(config.baseURL);
  return betterAuth({
    appName: "ILUMA CITY",
    baseURL: config.baseURL,
    secret: config.secret,
    database: new Pool({
      connectionString: config.dbString,
      max: 4,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    }),
    hooks: {
      // Better Auth supplies the matched endpoint path, including for direct POST requests.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        if (!proofRemaining(ctx.getCookie(entry.name), config.baseURL, config.secret)) {
          throw new APIError("FORBIDDEN", {
            code: "CITY_ENTRY_REQUIRED", message: "Επανάλαβε τον αρχικό έλεγχο ασφαλείας.",
          });
        }
        const valid = await verifyTurnstile(config.baseURL, process.env.CITY_TURNSTILE_SECRET,
          ctx.headers?.get("x-captcha-response") ?? null, "city_login");
        if (!valid) throw new APIError("FORBIDDEN", {
          code: "CITY_CHALLENGE_REQUIRED", message: "Επανάλαβε την επαλήθευση ασφαλείας.",
        });
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-out" || (ctx.path === "/sign-in/email" && !isAPIError(ctx.context.returned))) {
          ctx.setCookie(entry.name, "", { ...entry.options, maxAge: 0 });
        }
      }),
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
    },
    session: {
      expiresIn: 60 * 60 * 8,
      updateAge: 60 * 15,
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 10,
      storage: "database",
    },
    plugins: [
      admin({ defaultRole: "user" }),
      twoFactor({ issuer: "ILUMA CITY", skipVerificationOnEnable: false }),
    ],
  });
}

let instance: ReturnType<typeof createCityAuth> | undefined;

export function getCityAuth() {
  if (!instance) {
    instance = createCityAuth();
  }
  return instance;
}
