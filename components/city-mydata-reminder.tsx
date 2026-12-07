'use client';

import { useState } from 'react';

export function CityMydataReminder({text}:{text:string}) {
  const [status,setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Το κείμενο αντιγράφηκε.');
    } catch {
      setStatus('Μπορείς να αντιγράψεις το κείμενο από το παρακάτω πεδίο.');
    }
  }

  return <details style={{margin:'12px 0'}} onToggle={()=>setStatus('')}>
    <summary>Κείμενο υπενθύμισης πληρωμής</summary>
    <textarea aria-label="Κείμενο υπενθύμισης πληρωμής" readOnly value={text} rows={7}
      style={{width:'100%',marginTop:8}}/>
    <button type="button" className="button button-outline" onClick={()=>void copy()}>Αντιγραφή</button>
    {status&&<span role="status" style={{marginInlineStart:8}}>{status}</span>}
  </details>;
}
