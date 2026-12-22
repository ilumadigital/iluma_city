'use client';
import {DeleteRecord} from './city-delete-record';
import {useState} from 'react';
import Link from 'next/link';
import type {LedgerRow} from '@/lib/city-annual-ledger';
import {statementMoney} from '@/lib/city-client-statement';

const channels:Record<string,string>={charge:'Χρέωση',nexi:'Nexi',bank:'Τραπεζική μεταφορά',
  cash:'Μετρητά',other:'Λοιπά',invoices:'Είσπραξη παραστατικού'};
const fields = [['charged','Χρεώσεις'],['nexi','Nexi'],['bank','Τραπεζικές μεταφορές'],
  ['cash','Μετρητά'],['other','Λοιπά'],['invoices','Απευθείας σε παραστατικά'],
  ['balance','Ενεργό υπόλοιπο'],['future','Μελλοντικό υπόλοιπο'],['credit','Πιστωτικό']] as const;

export function AnnualClients({rows,until,reload}:{rows:LedgerRow[];until:string;reload:()=>void}){
  const [query,filter]=useState('');
  const visible=rows.filter(r=>r.name.toLocaleLowerCase('el').includes(query.trim().toLocaleLowerCase('el')));
  return <section className="annual-clients">
    <div className="city-client-actions">
      <h3>Κινήσεις ανά πελάτη</h3>
      <input type="search" aria-label="Αναζήτηση στην ετήσια εικόνα" placeholder="Αναζήτηση πελάτη" className="no-print"
        value={query} onChange={e=>filter(e.target.value)}/>
    </div>
    <p>Οι χρεώσεις αφορούν αιτήματα που εκδόθηκαν μέσα στο έτος. Τα υπόλοιπα συμφωνιών έως {until.split('-').reverse().join('/')} περιλαμβάνουν και προηγούμενα έτη. Οι απευθείας εισπράξεις παραστατικών εμφανίζονται ανάλογα με τα δικαιώματά σου και δεν μειώνουν ξανά τα υπόλοιπα συμφωνιών.</p>
    {!visible.length&&<p>Δεν βρέθηκαν κινήσεις ή υπόλοιπα.</p>}
    {visible.map(r=>{
      const money=(n:string|bigint)=>statementMoney(BigInt(n),r.currency);
      const total=BigInt(r.nexi)+BigInt(r.bank)+BigInt(r.cash)+BigInt(r.other)+BigInt(r.invoices);
      return <article className="client-ledger" key={r.client_id+r.currency}>
        <header><Link href={'/clients/'+r.client_id+'?view=projects'}>{r.name} ↗</Link>
          <strong>Εισπράξεις · {money(total)}</strong></header>
        <dl>{fields.map(([key,label])=>['cash','other','invoices','credit'].includes(key)&&r[key]==='0'?null:
          <div key={key}><dt>{label}</dt><dd>{money(r[key])}</dd></div>)}</dl>
        {!!r.movements.length&&<details><summary>Αναλυτικές κινήσεις · {r.movements.length}</summary>
          {r.movements.map(m=><div className="ledger-line" key={m.kind+m.id}>
            <span>{m.day.split('-').reverse().join('/')}</span><span>{channels[m.kind]}<small>{m.label}</small></span>
            <b>{money(m.amount)}</b>
            {['bank','cash','other'].includes(m.kind)&&<DeleteRecord kind="payment" id={m.id}
              title={[r.name,channels[m.kind],m.day.split('-').reverse().join('/'),money(m.amount),m.label].join(' · ')}
              paidCents={m.amount} paid={money(m.amount)} onDeleted={reload}/>}
          </div>)}
        </details>}
      </article>
    })}
  </section>;
}
