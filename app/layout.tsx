import type { Metadata,Viewport } from 'next';
import './globals.css';
import './auth.css';
import './city-utilities.css';
import './corporate.css';
import './workspace.css';
export const viewport:Viewport={themeColor:'#304fc8',width:'device-width',initialScale:1,viewportFit:'cover'};
export const metadata: Metadata = {manifest:'/manifest.webmanifest',icons:{apple:'/city-icon/180',icon:'/city-icon/192'},appleWebApp:{capable:true,title:'ILUMA CITY',statusBarStyle:'default'},title:'ILUMA CITY — Secure CRM', description:'ILUMA Digital Agency · CRM'};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="el"><body>{children}</body></html>}
