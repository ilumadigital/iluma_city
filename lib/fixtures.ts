// Fictional preview fixtures ONLY. Never commit real customer or finance data.
export type Stage = 'Booked'|'Making changes'|'Need info'|'Building'|'Draft review'|'Waiting payment'|'Paid';
export type Card = {id:string;name:string;service:string;amount:number;due:string;stage:Stage;priority?:'high'|'medium'|'low'};
export const stageOrder:Stage[]=['Booked','Making changes','Need info','Building','Draft review','Waiting payment','Paid'];
export const initialCards:Card[]=[
 {id:'a1',name:'North Studio',service:'Website redesign',amount:1800,due:'19/11',stage:'Booked'},
 {id:'a2',name:'Urban Lab',service:'Brand identity',amount:980,due:'21/11',stage:'Making changes',priority:'high'},
 {id:'a3',name:'The Green Room',service:'Landing page',amount:650,due:'23/11',stage:'Need info'},
 {id:'a4',name:'Atlas Clinic',service:'Corporate website',amount:2400,due:'25/11',stage:'Building'},
 {id:'a5',name:'Origin Café',service:'SEO & GBP',amount:490,due:'26/11',stage:'Draft review'},
 {id:'a6',name:'Forma Architecture',service:'Web maintenance',amount:320,due:'20/11',stage:'Waiting payment',priority:'high'},
 {id:'a7',name:'Mosaic Works',service:'E-commerce',amount:3600,due:'17/11',stage:'Paid'}
];
export const leadRows=[
 {name:'Studio Twenty',city:'Αθήνα',source:'CSV',phone:'—',status:'To call'},
 {name:'NOVA Hospitality',city:'Πάτρα',source:'Referral',phone:'—',status:'Follow up'},
 {name:'Kinesis Wellness',city:'Θεσσαλονίκη',source:'Website',phone:'—',status:'Booked'},
 {name:'Element Legal',city:'Αθήνα',source:'CSV',phone:'—',status:'No answer'}
];
export const months=['Ιαν','Φεβ','Μαρ','Απρ','Μάι','Ιουν','Ιουλ','Αυγ','Σεπ','Οκτ','Νοε','Δεκ'];
export const monthSeries=[5100,5800,6250,5900,7650,8100,6900,7450,9000,8150,6350,0];
export const subscriptionRows=[
 {name:'North Studio',service:'Hosting',value:25,paid:10},
 {name:'Urban Lab',service:'SEO retainer',value:180,paid:11},
 {name:'Origin Café',service:'Support',value:55,paid:10},
 {name:'Atlas Clinic',service:'Maintenance',value:40,paid:11}
];
export const initialTasks=[
 {id:'t1',title:'Προετοιμασία προσφοράς για Urban Lab',bucket:'Changes',priority:'high',done:false},
 {id:'t2',title:'Homepage review για Atlas Clinic',bucket:'Build',priority:'medium',done:false},
 {id:'t3',title:'Έλεγχος εκκρεμών πληρωμών',bucket:'Pay now',priority:'high',done:false},
 {id:'t4',title:'Εβδομαδιαίο internal review',bucket:'General',priority:'low',done:true}
];
