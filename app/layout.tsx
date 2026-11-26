import type { Metadata } from 'next';
import './globals.css';
import './auth.css';
export const metadata: Metadata = {title:'ILUMA CITY — Secure CRM', description:'ILUMA Digital private CRM — protected by user login and TOTP'};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="el"><body>{children}</body></html>}
