'use client';

import { useState, type FormEvent } from 'react';

export function CityMydataIssuerSetting({ initialVat = '', onSaved }: {
  initialVat?: string; onSaved: (vat: string) => void;
}) {
  const [vat,setVat] = useState(initialVat);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const valid = /^\d{9}$/.test(vat) && vat !== '000000000';

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !valid) return;
    setSaving(true);setError('');
    try {
      const response=await fetch('/api/city/settings/mydata',{
        method:'PUT',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({issuerVat:vat})
      });
      if (!response.ok) {
        const result=await response.json() as {error?:string};
        throw new Error(result.error||'Η αποθήκευση απέτυχε.');
      }
      onSaved(vat);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Η αποθήκευση απέτυχε.');
    } finally {setSaving(false);}
  }

  return <form onSubmit={save} style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'end'}}>
    <label>ΑΦΜ εκδότη της εταιρείας
      <input value={vat} onChange={event=>setVat(event.target.value)} inputMode="numeric"
        autoComplete="off" maxLength={9} required disabled={saving} style={{display:'block',padding:9}}/>
    </label>
    <button className="button button-green" disabled={!valid||saving||vat===initialVat}>
      {saving?'Αποθήκευση…':'Αποθήκευση ΑΦΜ'}
    </button>
    {error&&<p role="alert">{error}</p>}
  </form>;
}
