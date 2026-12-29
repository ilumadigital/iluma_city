import 'server-only';
import {strToU8,zipSync} from 'fflate';
import {financialLogo} from './city-financial-logo';
import {heading,contacts,columns,summaryLabels,figures,future,values,markText,directHeading,directColumns,bankLine,dateLabel,type StatementView} from './city-statement-view';

const sheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationships='http://schemas.openxmlformats.org/package/2006/relationships';
const main='application/vnd.openxmlformats-officedocument.spreadsheetml.';
const xml=(s:string)=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const cols='ABCDEFG';
const styles=`<styleSheet xmlns="${sheet}">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd&quot;/&quot;mm&quot;/&quot;yyyy"/></numFmts>
<fonts count="4">${['25272C','171717','FFFFFF','171717'].map((color,i)=>'<font>'+(i?'<b/>':'')+'<sz val="'+[10,11,10,15][i]+'"/><color rgb="FF'+color+'"/><name val="Calibri"/></font>').join('')}</fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
${['F2F4F6','171717','EDFAC5'].map(c=>'<fill><patternFill patternType="solid"><fgColor rgb="FF'+c+'"/></patternFill></fill>').join('')}</fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">${[[0,0,0],[3,0,0],[1,2,0],[2,3,0],[1,4,4],[0,0,164],[0,0,4],[1,2,4],[0,2,4],[0,2,0]].map(([f,b,n])=>
 `<xf fontId="${f}" fillId="${b}" borderId="0" numFmtId="${n}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="${n===4?'right':'left'}" vertical="center" wrapText="1" indent="1"/></xf>`).join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
const rels=(items:string[][])=>`<Relationships xmlns="${relationships}">${items.map(([type,target],i)=>`<Relationship Id="rId${i+1}" Type="${office}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

// Only dates and verified integer cents become numeric cells. Contact text is never a formula.
export function statementXlsx(view:StatementView){
 const rows:string[]=[],merges:string[]=[];
 type Cell=[string,number,number?];
 function add(cells:Cell[],height=23){
   const r=rows.length+1;
   let col=0;
   const body=cells.map(([value,style,span=1])=>{
     const ref=cols[col]+r;col+=span;
     if(span>1)merges.push(`<mergeCell ref="${ref}:${cols[col-1]}${r}"/>`);
     const tag=`<c r="${ref}" s="${style}"`;
     if(style===5)return tag+'><v>'+(Date.parse(value)/86400000+25569)+'</v></c>';
     if([4,6,7,8].includes(style)){
       const cents=BigInt(value);
       return tag+'><v>'+String(cents/BigInt(100))+'.'+String(cents%BigInt(100)).padStart(2,'0')+'</v></c>';
     }
     return tag+' t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';
   }).join('');
   rows.push(`<row r="${r}" ht="${height}" customHeight="1">${body}</row>`);
 }
 const tall=(text:string,width:number)=>10+16*text.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/width)),0);
 add([['',0],[heading+'   ·   '+dateLabel(view.today),1,6]],51);
 add([['Εταιρεία έκδοσης',2,3],['Πελάτης',2,4]]);
 const parties=[view.issuer,view.customer].map(p=>[p.name,...contacts(p)]);
 parties[0].forEach((_,i)=>add(parties.map((p,j)=>[p[i],0,j?4:3]),Math.max(...parties.map(p=>tall(p[i],52)))));
 for(const {totals:t,rows:entries,banks} of view.groups){
   add([['Σύνοψη · '+t.currency,1,7]],34);
   add(summaryLabels.map((s,i)=>[s,2,i?2:3]));
   add(figures(t).map((v,i)=>[v,i===2?4:7,i?2:3]),28);
   add([[future(t),0,7]]);
   add([['Κινήσεις · '+t.currency,1,7]],34);
   add(columns.map(s=>[s,3]));
   entries.forEach((m,i)=>{
     const style=i%2?9:0;
     const marks=markText(m.marks.slice(0,12));
     add([[m.day,5],[m.description,style],[marks,style],...values(m).map<Cell>(v=>[v,i%2?8:6])],
       Math.max(tall(m.description,35),tall(marks,20)));
     for(let j=12;j<m.marks.length;j+=12){
       const more=markText(m.marks.slice(j,j+12));
       add([['',style],['Συνέχεια',style],[more,style]],tall(more,20));
     }
   });
   if(!entries.length)add([['Δεν υπάρχουν κινήσεις.',0,7]]);
   if(banks.length)add([['Τραπεζικοί λογαριασμοί · '+t.currency,2,7]]);
   banks.forEach(b=>add([[bankLine(b),0,7]],tall(bankLine(b),112)));
 }
 if(view.direct.length){
   add([[directHeading,1,7]],34);
   add(directColumns.map((s,i)=>[s,3,i===1?3:2]));
   view.direct.forEach((r,i)=>add([[r.day,5,2],[r.mark,i%2?9:0,3],[r.cents,i%2?8:6,2]]));
 }
 const files:Record<string,string>={
   '[Content_Types].xml':`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>
    <Override PartName="/xl/workbook.xml" ContentType="${main}sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${main}styles+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${main}worksheet+xml"/>
    <Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`,
   '_rels/.rels':rels([['officeDocument','xl/workbook.xml']]),
   'xl/workbook.xml':`<workbook xmlns="${sheet}" xmlns:r="${office}"><sheets><sheet name="Καρτέλα πελάτη" sheetId="1" r:id="rId1"/></sheets></workbook>`,
   'xl/_rels/workbook.xml.rels':rels([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']]),
   'xl/styles.xml':styles,
   'xl/worksheets/sheet1.xml':`<worksheet xmlns="${sheet}" xmlns:r="${office}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
    <cols>${[20,46,27,21,21,21,21].map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${rows.join('')}</sheetData><mergeCells count="${merges.length}">${merges.join('')}</mergeCells>
    <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/><drawing r:id="rId1"/></worksheet>`,
   'xl/worksheets/_rels/sheet1.xml.rels':rels([['drawing','../drawings/drawing1.xml']]),
   'xl/drawings/_rels/drawing1.xml.rels':rels([['image','../media/logo.png']]),
   'xl/drawings/drawing1.xml':`<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${office}">
    <oneCellAnchor><from><col>0</col><colOff>80000</colOff><row>0</row><rowOff>110000</rowOff></from><ext cx="1050000" cy="425000"/>
    <pic><nvPicPr><cNvPr id="1" name="ILUMA"/><cNvPicPr/></nvPicPr><blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></blipFill>
    <spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></spPr></pic><clientData/></oneCellAnchor></wsDr>`
 };
 const data=Object.fromEntries(Object.entries(files).map(([k,v])=>[k,strToU8(v)]));
 return Buffer.from(zipSync({...data,'xl/media/logo.png':financialLogo},{mtime:new Date('2020-01-01T00:00:00Z')}));
}
