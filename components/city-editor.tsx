'use client';
import {useEffect,useId,useRef,type ReactNode} from 'react';

// Native modal focus containment, Escape handling and return to the opener.
export function CityEditor({title,children,busy,error,dismiss}:{
  title:string; children:ReactNode; busy:boolean; error:string; dismiss:()=>void;
}){
  const ref=useRef<HTMLDialogElement>(null);
  const id=useId();
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement|HTMLTextAreaElement>('input:not([type=hidden]),textarea')?.focus();
    return ()=>dialog.close();
  },[]);
  return <dialog className="city-editor" ref={ref} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();if(!busy)dismiss()}}>
    <header><h2 id={id}>{title}</h2>
      <button type="button" className="button button-outline" disabled={busy} onClick={dismiss}>Κλείσιμο</button>
    </header>
    <div>{children}{error&&<p role="alert">{error}</p>}</div>
  </dialog>
}
