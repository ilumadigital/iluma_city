import type { Metadata } from 'next';
import './globals.css';
import './auth.css';
import './city-utilities.css';
import './corporate.css';
import './workspace.css';
export const metadata: Metadata = {title:'ILUMA CITY — Secure CRM', description:'ILUMA Digital Agency · CRM'};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="el"><body>{children}</body></html>}
