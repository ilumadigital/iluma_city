// One specialization per category, in the same order as iluma.gr/contact.
export const invitationServices = [
  [['custom website', 'Custom Website'], ['web-development', 'Web Development'],
    ['website-redesign', 'Website Redesign'], ['wordpress-development', 'WordPress Development'],
    ['website-support', 'Τεχνική υποστήριξη ιστοσελίδας']],
  [['eshop', 'Κατασκευή eShop'], ['eshop-support', 'Τεχνική υποστήριξη eShop'],
    ['checkout', 'Βελτιστοποίηση checkout'], ['guest-checkout', 'Αγορά χωρίς εγγραφή']],
  [['cloud-hosting', 'Premium Cloud Hosting']],
  [['performance-marketing', 'Performance Marketing'], ['google-ads', 'Google Ads'],
    ['meta-ads', 'Meta Ads'], ['remarketing', 'Meta Remarketing']],
  [['chatgpt-ads', 'ChatGPT Ads']],
  [['radio-ads', 'Ραδιοφωνική διαφήμιση']],
  [['seo-geo', 'SEO & GEO'], ['seo', 'SEO για Google'], ['geo', 'GEO & AI Search']],
  [['social-content', 'Social Content']],
  [['branding', 'Visual & Brand Identity'], ['ui-ux', 'UI/UX Design']],
  [['other', 'Άλλο / Custom Project'], ['custom-web-application', 'Custom Web Applications'],
    ['business-automation', 'Αυτοματοποίηση διαδικασιών'], ['crm-integration', 'Διασύνδεση με CRM'],
    ['mobile-application', 'Mobile Applications']],
] as const;

export const invitationFields = [
  ['ref', 'Αναφορά', 'mockup-demo-iliadis'],
  ['utm_source', 'Πηγή', 'greglef'],
  ['utm_medium', 'Μέσο', 'demo-marketing'],
  ['utm_campaign', 'Καμπάνια', 'iluma_leads'],
  ['utm_content', 'Περιεχόμενο', 'iliadis-demo'],
] as const;

export type InvitationTracking = Partial<Record<typeof invitationFields[number][0], string>>;

export function invitationUrl(services: string[], fields: InvitationTracking) {
  const params = new URLSearchParams();
  for (const service of new Set(services.map(value => value.trim()).filter(Boolean))) {
    params.append('service', service);
  }
  if (!params.has('service')) return '';
  for (const [key] of invitationFields) {
    const value = fields[key]?.trim();
    if (value) params.set(key, value);
  }
  return 'https://iluma.gr/contact/?' + params.toString().replaceAll('+', '%20');
}
