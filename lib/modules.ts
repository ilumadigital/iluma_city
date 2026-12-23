export const modules = [
 {slug:'home',label:'Home',icon:'◫',group:'Overview'},
 {slug:'calendar',label:'Calendar',icon:'▦',group:'Overview'},
 {slug:'leads',label:'Leads',icon:'◎',group:'Sales'},
 {slug:'clients',label:'Clients',icon:'▣',group:'Sales'},
 {slug:'messages',label:'SMS & Email',icon:'✉',group:'Sales'},
 {slug:'board',label:'Board',icon:'▥',group:'Operations'},
 {slug:'to-do',label:'To Do',icon:'✓',group:'Operations'},
 {slug:'ideas',label:'Ideas',icon:'✧',group:'Operations'},
 {slug:'proposals',label:'Προσφορές',icon:'▥',group:'Finance'},
 {slug:'projects',label:'Συμφωνίες',icon:'▥',group:'Finance'},
 {slug:'bank-transfers',label:'Καταθέσεις',icon:'▤',group:'Finance'},
 {slug:'invoices',label:'Invoices · myDATA',icon:'▤',group:'Finance'},
 {slug:'vat-lookup',label:'Αναζήτηση με ΑΦΜ',icon:'◎',group:'Finance'},
 {slug:'monthly',label:'Monthly',icon:'↻',group:'Finance'},
 {slug:'renewals',label:'Renewals',icon:'◷',group:'Finance'},
 {slug:'remaining',label:'Remaining',icon:'◌',group:'Finance'},
 {slug:'year',label:'Year',icon:'▤',group:'Finance'},
 {slug:'settings',label:'Ρυθμίσεις',icon:'⚙',group:'System'}
] as const;
export const moduleSlugs=modules.map(m=>m.slug);
export type ModuleSlug=typeof modules[number]['slug'];
