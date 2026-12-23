// Intentionally pure so the crypto can be verified with offline fixtures.
// Never import this helper into a client component.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export type MydataCredentials = { username: string; subscriptionKey: string; issuerVat?: string };

function encryptionKey(): Buffer {
  const raw = process.env.CITY_SETTINGS_ENCRYPTION_KEY || '';
  if (!/^[a-fA-F0-9]{64}$/.test(raw))
    throw new Error('CITY_SETTINGS_KEY_MISSING');
  return Buffer.from(raw,'hex');
}
type IntegrationProvider = 'mydata' | 'gateway_staging' | 'gemi' | 'bulker' | 'calendar' | 'push' | 'message';

function associatedData(organizationId: string, provider: IntegrationProvider): Buffer {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,36}$/i.test(organizationId))
    throw new Error('INVALID_ORGANIZATION');
  return Buffer.from('ILUMA-CITY:'+provider+':credentials:v1:'+organizationId,'utf8');
}
export function encryptIntegrationCredentials(organizationId:string, provider:IntegrationProvider, values:Record<string,unknown>):string {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);
  cipher.setAAD(associatedData(organizationId,provider));
  const content=Buffer.from(JSON.stringify(values),'utf8');
  const encrypted=Buffer.concat([cipher.update(content),cipher.final()]);
  const tag=cipher.getAuthTag();
  return ['v1',iv.toString('base64url'),tag.toString('base64url'),encrypted.toString('base64url')].join('.');
}
export function decryptIntegrationCredentials(organizationId:string, provider:IntegrationProvider, encrypted:string):Record<string,unknown> {
  if (typeof encrypted!=='string' || encrypted.length>(provider==='message'?48000:8192)) throw new Error('INVALID_CIPHER');
  const sections=encrypted.split('.');
  if (sections.length!==4 || sections[0]!=='v1' ||
      !/^[A-Za-z0-9_-]+$/.test(sections[1]) ||
      !/^[A-Za-z0-9_-]+$/.test(sections[2]) ||
      !/^[A-Za-z0-9_-]+$/.test(sections[3]))
    throw new Error('INVALID_CIPHER');
  const iv=Buffer.from(sections[1],'base64url');
  const tag=Buffer.from(sections[2],'base64url');
  if (iv.length!==12 || tag.length!==16) throw new Error('INVALID_CIPHER');
  const decipher=createDecipheriv('aes-256-gcm',encryptionKey(),iv);
  decipher.setAAD(associatedData(organizationId,provider));
  decipher.setAuthTag(tag);
  const out=Buffer.concat([
    decipher.update(Buffer.from(sections[3],'base64url')),
    decipher.final()
  ]);
  const decoded:unknown=JSON.parse(out.toString('utf8'));
  if (!decoded || typeof decoded!=='object' || Array.isArray(decoded))
    throw new Error('INVALID_CIPHER');
  return decoded as Record<string,unknown>;
}

export function encryptMydataCredentials(organizationId:string, values:MydataCredentials):string {
  return encryptIntegrationCredentials(organizationId,'mydata',values);
}

export function decryptMydataCredentials(organizationId:string, encrypted:string):MydataCredentials {
  const values=decryptIntegrationCredentials(organizationId,'mydata',encrypted);
  if (typeof values.username!=='string' || typeof values.subscriptionKey!=='string')
    throw new Error('INVALID_CIPHER');
  const {issuerVat}=values;
  return {username:values.username,subscriptionKey:values.subscriptionKey,
    ...(typeof issuerVat==='string' && /^\d{9}$/.test(issuerVat) && issuerVat!=='000000000' ? {issuerVat} : {})};
}
