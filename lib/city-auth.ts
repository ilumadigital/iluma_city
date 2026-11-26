import 'server-only';
import { betterAuth } from 'better-auth';
import { admin, twoFactor } from 'better-auth/plugins';
import { getAuthPool } from '@/lib/city-db';

// Must match verified existing Better Auth setup, plugins and secret.
// Do not run automatic auth migrations against the 6 existing public tables.
const secret = process.env.BETTER_AUTH_SECRET;
const baseURL = process.env.BETTER_AUTH_URL;
if (!secret || secret.length < 32 || !baseURL || !process.env.CITY_AUTH_DATABASE_URL) {
  throw new Error('CITY_AUTH_NOT_CONFIGURED');
}

export const auth = betterAuth({
  secret,
  baseURL,
  database: getAuthPool(),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
  },
  plugins: [admin(), twoFactor()],
});
