import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Workspace } from '@/components/workspace';

export const metadata:Metadata={title:'Καρτέλα πελάτη · ILUMA CITY'};

export default async function ClientPage({params,searchParams}:{
  params:Promise<{id:string}>;searchParams:Promise<{view?:string|string[]}>;
}) {
  const {id}=await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) notFound();
  const {view}=await searchParams;
  const clientView=typeof view==='string'?view:undefined;
  return <Workspace key={id+':'+(clientView??'')} active="clients" clientId={id} clientView={clientView}/>;
}
