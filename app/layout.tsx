import type { Metadata,Viewport } from 'next';
import {InstallListener} from '@/components/city-push-settings';
import './globals.css';
import './auth.css';
import './city-utilities.css';
import './corporate.css';
import './workspace.css';
import './agreements.css';
import './messages.css';
export const viewport:Viewport={themeColor:'#304fc8',width:'device-width',initialScale:1,viewportFit:'cover'};
export const metadata: Metadata = {manifest:'/manifest.webmanifest',icons:{apple:'/city-icon/180?v=2',icon:[{url:'/cityfavicon.png',type:'image/png'},{url:'/cityfavicon.webp',type:'image/webp'}]},appleWebApp:{capable:true,title:'ILUMA CRM',statusBarStyle:'default'},applicationName:'ILUMA CRM',title:'ILUMA CRM', description:'ILUMA Digital Agency · CRM'};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="el"><body><InstallListener/>{children}</body></html>}
