type Source={day:string;currency:string;bank:string;nexi:string;manual:string};
export function collectionBars(rows:Source[],currency:string,today:string,month:boolean){
 const end=Date.parse(today+'T00:00:00Z');
 const count=month?new Date(end).getUTCDate():7;
 const step=month?Math.ceil(count/7):1;
 const bars:{start:string;end:string;values:bigint[];total:bigint}[]=[];
 const selected=new Map(rows.filter(r=>r.currency===currency).map(r=>[r.day,r]));
 for(let i=0;i<count;i++){
  const day=new Date(end-(count-i-1)*86400000).toISOString().slice(0,10);
  if(i%step===0)bars.push({start:day,end:day,values:Array<bigint>(3).fill(BigInt(0)),total:BigInt(0)});
  const bar=bars[bars.length-1],row=selected.get(day);
  bar.end=day;
  if(row)[row.bank,row.nexi,row.manual].forEach((value,k)=>{
   bar.values[k]+=BigInt(value);bar.total+=BigInt(value);
  });
 }
 return bars;
}
