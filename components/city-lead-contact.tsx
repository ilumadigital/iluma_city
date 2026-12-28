'use client';
import { useState } from 'react';
import { leadCall, leadEmail } from '@/lib/city-lead-contact';
import { DirectMessage } from './city-message-center';
import { CitySymbol } from './city-symbol';

type Contact = {
  id: string;
  company_name: string;
  phone: string | null;
  email?: string | null;
  website_details?: Record<string, unknown> | null;
};

function CallLink({ call }: { call: NonNullable<ReturnType<typeof leadCall>> }) {
  const whatsapp = call.kind === 'whatsapp';
  return (
    <a className="button button-outline" href={call.href} data-channel={call.kind}
      target={whatsapp ? '_blank' : undefined} rel="noopener noreferrer">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 3h4l2 5-3 2a16 16 0 0 0 7 7l2-3 5 2v4a2 2 0 0 1-2 2A19 19 0 0 1 2 5a2 2 0 0 1 2-2Z"/>
      </svg>
      {whatsapp ? 'Κλήση WhatsApp' : 'Κλήση'}
    </a>
  );
}

export function AddLeadContact({ lead }: { lead: Contact }) {
  return (
    <a className="button button-outline lead-add-contact" href={'/api/city/leads/' + encodeURIComponent(lead.id) + '/contact.vcf'}
      aria-label={'Προσθήκη επαφής · ' + lead.company_name}>
      <CitySymbol name="contact-round" size={17}/> Προσθήκη επαφής
    </a>
  );
}

export function LeadContact({ lead, canMessage }: { lead: Contact; canMessage: boolean }) {
  const [channel, compose] = useState<'email'|'sms'>();
  const [editing, edit] = useState(false);
  const [number, setNumber] = useState('');
  const call = leadCall(lead.phone);
  const corrected = leadCall(number);
  return (
    <>
      <div className="lead-contact" role="group" aria-label={'Επικοινωνία με ' + lead.company_name}>
        {call ? <CallLink call={call}/> :
          <button type="button" className="button button-outline" aria-expanded={editing}
            onClick={() => { setNumber(lead.phone ?? ''); edit(!editing); }}>
            {editing ? 'Ακύρωση' : 'Κλήση'}
          </button>}
        {canMessage && <button type="button" className="button button-outline" aria-haspopup="dialog"
          onClick={() => compose('email')}>
          <CitySymbol name="envelope" size={17}/> Email
        </button>}
        {canMessage && <button type="button" className="button button-outline" aria-haspopup="dialog"
          onClick={() => compose('sms')}>
          <CitySymbol name="chat" size={17}/> SMS
        </button>}
        {!call && editing && <div className="lead-call-number">
          <label>Τηλέφωνο με κωδικό χώρας
            <input type="tel" value={number} maxLength={60} placeholder="+30…" onChange={e => setNumber(e.target.value)}/>
          </label>
          <small>Ο αριθμός θα χρησιμοποιηθεί μόνο για αυτή την κλήση.</small>
          {corrected && <CallLink call={corrected}/>}
        </div>}
        {(call ?? (editing ? corrected : null))?.kind === 'whatsapp' &&
          <small>Για κλήση, πάτησε το ακουστικό στη συνομιλία του WhatsApp.</small>}
        <AddLeadContact lead={lead}/>
      </div>
      {channel && canMessage && <DirectMessage target={{
        source: 'lead', id: lead.id, name: lead.company_name, channel,
        address: channel==='sms' ? lead.phone??'' : leadEmail(lead), firstContact: true,
      }} close={() => compose(undefined)} />}
    </>
  );
}
