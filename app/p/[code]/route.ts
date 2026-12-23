import { smsRedirect } from '@/lib/city-sms-redirect';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  return smsRedirect((await params).code, 'sms-payment');
}
