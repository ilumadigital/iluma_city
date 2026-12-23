'use client';

import { useRef, useState } from 'react';
import { invitationFields, invitationServices, invitationUrl, type InvitationTracking } from '@/lib/city-lead-invitation';
import { EntryDialog } from './city-entry-dialog';
import '@/app/lead-invitation.css';

export function LeadInvitation() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="button button-outline invite-lead" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M9 15l6-6m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2"/>
        </svg>
        Πρόσκληση Lead
      </button>
      {open && <InvitationDrawer close={() => setOpen(false)} />}
    </>
  );
}

function InvitationDrawer({ close }: { close: () => void }) {
  const [services, setServices] = useState<string[]>([]);
  const [tracking, setTracking] = useState<InvitationTracking>({ utm_campaign: 'iluma_leads' });
  const [notice, setNotice] = useState('');
  const preview = useRef<HTMLTextAreaElement>(null);
  const url = invitationUrl(services, tracking);

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (preview.current?.value === url) setNotice('Ο σύνδεσμος αντιγράφηκε.');
    } catch {
      preview.current?.focus();
      preview.current?.select();
      setNotice('Επίλεξε «Αντιγραφή» από το μενού της συσκευής ή πάτησε Ctrl/Cmd + C.');
    }
  }

  return (
    <EntryDialog title="Πρόσκληση Lead" busy={false} close={close}>
      <form className="lead-invitation" autoComplete="off" onChange={() => setNotice('')}
        onSubmit={event => { event.preventDefault(); void copy(); }}>
        <section>
          <h3>Επιλέξτε υπηρεσίες <span>{services.length}</span></h3>
          <p>Διάλεξε μία ή περισσότερες υπηρεσίες για τη φόρμα επικοινωνίας.</p>
          <div className="invite-options">
            {invitationServices.map(group => {
              const [key, defaultName] = group[0];
              const label = key === 'custom website' ? 'Web Development' : defaultName;
              const selected = services.find(value => group.some(([id]) => id === value));
              return (
                <div key={key} className="invite-option" data-selected={!!selected}>
                  <label>
                    <input type="checkbox" checked={!!selected} onChange={() =>
                      setServices(selected ? services.filter(id => id !== selected) : [...services, key])} />
                    {label}
                    {group.length > 1 && !selected && <small aria-hidden="true">{key === 'custom website' ? 'Custom Website κ.ά.' : '+' + (group.length - 1)}</small>}
                  </label>
                  {selected && group.length > 1 && (
                    <select aria-label={'Εξειδίκευση · ' + label} value={selected} onChange={event =>
                      setServices(services.map(id => id === selected ? event.target.value : id))}>
                      {group.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        <section>
          <h3>Στοιχεία καμπάνιας</h3>
          <p>Τα πεδία είναι προαιρετικά. Ό,τι συμπληρώσεις θα φαίνεται στον σύνδεσμο.</p>
          <div className="invite-fields">
            {invitationFields.map(([key, label, example]) => (
              <label key={key}>
                <span>{label} <small>{key}</small></span>
                <input type="text" name={key} maxLength={key === 'ref' ? 160 : 120} spellCheck={false}
                  autoCapitalize="none" value={tracking[key] ?? ''} placeholder={'π.χ. ' + example}
                  onChange={event => setTracking({ ...tracking, [key]: event.target.value })} />
              </label>
            ))}
          </div>
        </section>
        <div className="invite-result">
          <label>
            Σύνδεσμος πρόσκλησης
            <textarea rows={3} ref={preview} readOnly value={url} dir="ltr" onFocus={e => e.target.select()}
              placeholder="Επίλεξε υπηρεσία για να δημιουργηθεί το link προς το iluma.gr/contact/" />
          </label>
          {services.length > 1 && <p>Πριν στείλεις το link, έλεγξε στην προεπισκόπηση ότι εμφανίζονται και οι {services.length} επιλογές.</p>}
          <div className="entry-actions">
            <span role="status">{notice}</span>
            {url && <a className="button button-outline" href={url} target="_blank" rel="noopener noreferrer">Προεπισκόπηση ↗</a>}
            <button type="submit" className="button button-green" disabled={!url}>Αντιγραφή συνδέσμου</button>
          </div>
        </div>
      </form>
    </EntryDialog>
  );
}
