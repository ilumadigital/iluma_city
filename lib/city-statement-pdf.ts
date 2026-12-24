import 'server-only';
import PDFDocument from 'pdfkit';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {financialLogo} from './city-financial-logo';
import {heading,contacts,columns,summaryLabels,figures,future,movementCells,receiptCells,directHeading,directColumns,bankLine,dateLabel,money,type StatementView} from './city-statement-view';

export async function statementPdf(view:StatementView){
 const [normal,bold]=await Promise.all(['DejaVuSans.ttf','DejaVuSans-Bold.ttf'].map(name=>
   readFile(join(process.cwd(),'node_modules/dejavu-fonts-ttf/ttf',name))));
 const doc=new PDFDocument({size:'A4',layout:'landscape',margin:0,autoFirstPage:false,
   info:{Title:heading,Creator:'ILUMA Digital Agency',CreationDate:new Date(view.today)}});
 const chunks:Buffer[]=[];
 const done=new Promise<Buffer>((resolve,reject)=>{
   doc.on('data',b=>chunks.push(b)).once('error',reject).once('end',()=>resolve(Buffer.concat(chunks)));
 });
 doc.registerFont('body',normal).registerFont('strong',bold);
 const x=36,w=770,muted='#60656d',ink='#171717',pale='#f2f4f6';
 let page=0,y=0;
 function set(size=9,strong=false){return doc.font(strong?'strong':'body').fontSize(size)}
 function height(text:string,width:number,size=9,strong=false){return set(size,strong).heightOfString(text,{width})}
 function label(text:string,left:number,top:number,width:number,size=9,strong=false,color=ink,right=false){
   set(size,strong).fillColor(color).text(text,left,top,{width,align:right?'right':'left'});
 }
 function start(){
   doc.addPage();page++;
   doc.image(financialLogo,x,25,{fit:[105,44]});
   label(heading,200,30,606,17,true,ink,true);
   label(dateLabel(view.today),200,54,606,9,false,muted,true);
   doc.rect(x,76,w,2).fill('#d4ff00');
   doc.rect(x,555,w,0.6).fill('#dadee1');
   label('ILUMA Digital Agency',x,564,380,8,true);
   label('Σελίδα '+page,600,564,206,8,false,muted,true);y=90;
 }
 function section(title:string){
   label(title,x,y,w,11,true);y+=21;
 }
 function parties(){
   const people=[view.issuer,view.customer],width=w/2-18;
   people.forEach((_,i)=>label(i?'Πελάτης':'Εταιρεία έκδοσης',x+i*395,y,width,8,true,muted));y+=14;
   const lines=people.map(p=>[p.name,...contacts(p)]);
   for(let k=0;k<4;k++){
     const texts=lines.map(row=>row[k]||'—'),size=k?9:10;
     const h=Math.max(...texts.map(v=>height(v,width,size,!k)))+3;
     if(y+h>543)start();
     texts.forEach((v,i)=>label(v,x+i*395,y,width,size,!k));y+=h;
   }
   y+=13;
 }
 const widths=[80,179,134,94,95,94,94];
 function row(cells:string[],header=false,band=false){
   const direct=cells.length===3;
   const sizes=direct?[175,370,225]:widths;
   const h=Math.max(24,...cells.map((c,i)=>height(c,sizes[i]-14,9,header||i===cells.length-1)+12));
   if(y+h>544){start();section(direct?directHeading:'Κινήσεις · συνέχεια');row(direct?directColumns:columns,true)}
   if(header||band)doc.rect(x,y,w,h).fill(header?ink:pale);
   let pos=x;
   cells.forEach((c,i)=>{
     label(c,pos+7,y+6,sizes[i]-14,9,header||i===cells.length-1,header?'#ffffff':ink,i>=(direct?2:3));pos+=sizes[i];
   });y+=h;
 }
 for(const {totals:t,rows,banks} of view.groups){
   start();parties();
   if(y>375)start();
   section('Σύνοψη · '+t.currency);
   const amounts=figures(t).map(v=>money(v,t.currency)),cw=w/3;
   const size=amounts.some(v=>set(15,true).widthOfString(v)>cw-22)?11:15;
   const h=Math.max(...amounts.map(v=>height(v,cw-22,size,true)))+36;
   summaryLabels.forEach((v,i)=>{
     const left=x+i*cw;
     doc.roundedRect(left,y,cw-5,h,5).fill(i===2?'#edfac5':pale);
     label(v,left+9,y+8,cw-22,8,true,muted);
     label(amounts[i],left+9,y+24,cw-22,size,true);
   });
   y+=h+6;label(future(t),x,y,w,8,false,muted);y+=23;
   section('Κινήσεις');row(columns,true);
   rows.forEach((m,i)=>{
     // Bound each printed row so that a long list of MARKs can cross a page.
     row(movementCells({...m,marks:m.marks.slice(0,12)}),false,!!(i%2));
     for(let j=12;j<m.marks.length;j+=12)
       row(['','Συνέχεια',m.marks.slice(j,j+12).join('\n'),'','','',''],false,!!(i%2));
   });
   if(!rows.length){label('Δεν υπάρχουν κινήσεις.',x,y+6,w,9,false,muted);y+=22}
   y+=18;
   banks.forEach((b,i)=>{
     const line=bankLine(b),h=height(line,w,9)+9;
     const next=y+h+(i?0:21)>544;
     if(next)start();
     if(!i||next)section('Τραπεζικοί λογαριασμοί · '+t.currency);
     label(line,x,y,w);y+=h;
   });
 }
 if(view.direct.length){
   if(y+85>544)start();else y+=12;
   section(directHeading);row(directColumns,true);
   view.direct.forEach((r,i)=>row(receiptCells(r),false,!!(i%2)));
 }
 doc.end();return done;
}
