import {createHash} from 'node:crypto';
import {NextResponse,type NextRequest} from 'next/server';
import {getVerifiedCityUserId} from '@/lib/city-session';
import {CityAccessError,withCityTenant} from '@/lib/city-tenant';
import {financialEmail,financialId,FinancialInputError} from '@/lib/city-financial-fields';
import {bankMaxBytes,validatePrivatePdf} from '@/lib/city-bank-transfers';
import {customerStatement} from '@/lib/city-statement-data';
import {statementPdf} from '@/lib/city-statement-pdf';
import {statementXlsx} from '@/lib/city-statement-xlsx';
import {summaryText} from '@/lib/city-statement-view';
import {invoiceContext,storePdf} from '@/lib/city-invoice-files';
import {sendCustomerFiles,rememberAddress} from '@/lib/city-document-delivery';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
const download=(content:Buffer,filename:string)=>new Response(new Uint8Array(content),{headers:{
  ...headers,'Content-Type':filename.endsWith('.xlsx')?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/pdf',
  'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))
}});
function changed():never{throw new CityAccessError(409,'Τα στοιχεία άλλαξαν. Άνοιξε ξανά την προεπισκόπηση.')}
async function handle(req:NextRequest,write:boolean){
 try{
   const user=await getVerifiedCityUserId(req);
   if(!user||process.env.CITY_CRM_ENABLED!=='true')return json({error:'Απαιτείται σύνδεση.'},403);
   const p=req.nextUrl.searchParams;
   const upload=write&&p.get('action')==='upload';
   if(write){
     if(req.headers.get('origin')!==process.env.BETTER_AUTH_URL)return json({},403);
     const type=req.headers.get('content-type')||'',size=Number(req.headers.get('content-length'));
     if(!(size>0&&size<=(upload?bankMaxBytes+8192:4096))||
       !(upload?type.startsWith('multipart/form-data;'):type==='application/json'))
       return json({error:'Έλεγξε το αρχείο και το μέγεθός του (έως 4 MB).'},400);
   }
   return await withCityTenant(user,req.headers.get('x-city-organization-id'),write?'write':'read',async(db,org,role)=>{
     if(!['owner','admin'].includes(role))throw new CityAccessError(403,'Απαιτείται πρόσβαση Owner/Admin.');
     const input=write&&!upload?await req.json():null;
     const recipient=input?financialEmail(input.email,true)!:'';
     const id=input?financialId(input.id):'';
     if(input){
       const prior=await db.query('SELECT actor,recipient,target,revision FROM city_crm.document_deliveries WHERE organization_id=$1 AND id=$2',[org,id]);
       if(prior.rowCount){
         const r=prior.rows[0];
         if(r.actor!==user||r.recipient!==recipient||r.revision!==input.revision||r.target!==(p.has('client')?'statement:'+p.get('client'):'invoice:'+p.get('mark')))changed();
         return json({sent:true});
       }
     }
     if(p.has('client')&&!upload){
       const client=financialId(p.get('client'));
       const view=await customerStatement(db,org,client);
       const revision=createHash('sha256').update(JSON.stringify(view)).digest('hex');
       const format=p.get('format');
       if(!write&&!format)return json({view,revision});
       if(revision!==(write?input?.revision:p.get('revision')))changed();
       const base='kartela-'+(view.customer.vat.replace(/[^A-Za-z0-9]/g,'')||client.slice(0,8))+'-'+view.today;
       if(!write){
         if(format==='pdf')return download(await statementPdf(view),base+'.pdf');
         if(format==='xlsx')return download(statementXlsx(view),base+'.xlsx');
         return json({},400);
       }
       const subject='Καρτέλα Πελάτη: '+view.customer.name.replace(/[\r\n]/g,' ')+' - ILUMA Digital Agency';
       await sendCustomerFiles(db,org,{id,recipient,revision,target:'statement:'+client,subject,
         headline:'Καρτέλα πελάτη',message:'Σας επισυνάπτουμε την καρτέλα σας σε PDF και Excel.',
         sections:view.groups.map(g=>({heading:'Σύνοψη · '+g.totals.currency,body:summaryText(g.totals)})),
         files:[{filename:base+'.pdf',content:await statementPdf(view)},{filename:base+'.xlsx',content:statementXlsx(view)}]});
     }else{
       const mark=p.get('mark')??'';
       const {issuer,client}=await invoiceContext(db,org,user,mark,p.get('day')??'');
       if(upload){
         const file=(await req.formData()).get('pdf');
         const bytes=await validatePrivatePdf(file);
         const previous=p.has('revision')?financialId(p.get('revision')):null;
         return json(await storePdf(db,org,issuer,mark,(file as File).name,bytes,previous));
       }
       const revision=financialId(write?input?.revision:p.get('revision'));
       const {rows:[file]}=await db.query(`SELECT filename,content FROM city_crm.invoice_pdfs
         WHERE organization_id=$1 AND issuer=$2 AND mark=$3 AND version=$4 FOR SHARE`,[org,issuer,mark,revision]);
       if(!file)changed();
       if(!write)return download(file.content,file.filename);
       if((client?.id??null)!==input.clientId)changed();
       if(client&&!client.email&&typeof input.remember!=='boolean')throw new CityAccessError(400,'Επίλεξε αν θέλεις να αποθηκευτεί το email.');
       if(input.remember===true){
         if(!client||client.email)changed();
         await rememberAddress(db,org,user,client.id,recipient,id);
       }
       await sendCustomerFiles(db,org,{id,recipient,revision,target:'invoice:'+mark,subject:'Το Τιμολόγιό σας',
         headline:'Το Τιμολόγιό σας',message:'Συνημμένα θα βρείτε το τιμολόγιό σας για τις υπηρεσίες μας.',files:[file]});
     }
     return json({sent:true});
   });
 }catch(error){
   if(error instanceof CityAccessError)return json({error:error.message},error.status);
   if(error instanceof FinancialInputError||error instanceof SyntaxError)return json({error:error instanceof SyntaxError?'Έλεγξε τα στοιχεία.':error.message},400);
   return json({error:'Η ενέργεια δεν ολοκληρώθηκε. Δοκίμασε ξανά.'},503);
 }
}
export const GET=(req:NextRequest)=>handle(req,false);
export const POST=(req:NextRequest)=>handle(req,true);
