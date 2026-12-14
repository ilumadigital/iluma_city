export const stages:Record<string,string[]>={
 board:['Κλεισμένο','Αλλαγές','Αναμονή στοιχείων','Παραγωγή','Έλεγχος','Αναμονή πληρωμής','Εξοφλημένο','Σε σκέψη','Χαμένο','Παραδόθηκε'],
 'to-do':['Εκκρεμεί','Σε εξέλιξη','Ολοκληρώθηκε'],
 ideas:['Κάποτε','Σειρά έχει','Σε εξέλιξη','Ολοκληρώθηκε'],
 callbacks:['Πρώτη κλήση','Θερμή επαφή','Προγραμματισμένη','Επικοινωνήσαμε','Κλειστή'],
 calendar:['Ραντεβού','Κερδήθηκε','Σε σκέψη','Χάθηκε','Δεν προσήλθε','Ακυρώθηκε']
};
export const names:Record<string,string>={board:'Πίνακας έργων','to-do':'Εργασίες',ideas:'Ιδέες',callbacks:'Επικοινωνίες',calendar:'Ραντεβού'};
export type WorkItem={id:string;kind:string;title:string;notes:string;category:string;stage:string;priority:number;
 due_at:string|null;lead_id:string|null;client_id:string|null;assignee:string|null;version:number;archived:boolean;
 client_name:string|null;company_name:string|null;phone:string|null};
export type WorkList={items:WorkItem[];profiles:{user_id:string;display_name:string}[];actor:string;editable:boolean;calls:number;target:number;today:string};
export const closed=(item:WorkItem)=>['Επικοινωνήσαμε','Κλειστή','Ολοκληρώθηκε','Παραδόθηκε','Χαμένο'].includes(item.stage)||
 (item.kind==='calendar'&&item.stage!=='Ραντεβού');
