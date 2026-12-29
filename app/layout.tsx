import type { Metadata,Viewport } from 'next';
import {InstallListener} from '@/components/city-push-settings';
import './globals.css';
import './auth.css';
import './city-utilities.css';
import './corporate.css';
import './workspace.css';
import './agreements.css';
import './agenda.css';
import './messages.css';
import './customer-documents.css';
import './client-tasks.css';
import './dates.css';
export const viewport:Viewport={themeColor:'#304fc8',width:'device-width',initialScale:1,viewportFit:'cover'};
export const metadata: Metadata = {manifest:'/manifest.webmanifest',icons:{
  apple: {url:'/city-icon/180?v=3',sizes:'180x180',type:'image/png'},
  icon: [
    {url:'/favicon.ico?v=3',sizes:'16x16 32x32 48x48',type:'image/x-icon'},
    {url:'/cityfavicon.png?v=3',sizes:'200x200',type:'image/png'},
    {url:'/cityfavicon.webp?v=3',sizes:'200x200',type:'image/webp'}
  ]
},appleWebApp:{capable:true,title:'ILUMA CRM',statusBarStyle:'default'},applicationName:'ILUMA CRM',title:'ILUMA CRM', description:'ILUMA Digital Agency · CRM'};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="el"><body><InstallListener/>{children}</body></html>}
