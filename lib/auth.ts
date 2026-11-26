import { betterAuth } from "better-auth";
import { admin, twoFactor } from "better-auth/plugins";
import { Pool } from "pg";
import { sendCityPasswordResetEmail } from "@/lib/city-mail";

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
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendCityPasswordResetEmail({ to: user.email, url });
      },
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
