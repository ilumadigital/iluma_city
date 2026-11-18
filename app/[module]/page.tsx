import { notFound } from 'next/navigation';
import { Workspace } from '@/components/workspace';
import { moduleSlugs, type ModuleSlug } from '@/lib/modules';
export function generateStaticParams(){return moduleSlugs.map(module=>({module}))}
export default async function ModulePage({params}:{params:Promise<{module:string}>}){
 const {module}=await params;
 if(!moduleSlugs.includes(module as ModuleSlug)) notFound();
 return <Workspace active={module as ModuleSlug}/>;
}
