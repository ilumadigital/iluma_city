import 'server-only';

export const stagingOrigin = 'http://127.0.0.1:3316';

export function cityStagingMailpitEnabled() {
  return process.env.CITY_FINANCIAL_EMAIL_MODE==='mailpit'
    && process.env.BETTER_AUTH_URL===stagingOrigin
    && process.env.CITY_FINANCIAL_AUTOMATION_ORG==='8184cda9-bf44-4000-8507-7bd5365e3b58'
    && process.env.CITY_FINANCIAL_AUTOMATION_ACTOR==='city-staging-mailer';
}
