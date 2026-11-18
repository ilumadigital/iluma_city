import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {title:'ILUMA CITY — Preview', description:'ILUMA Digital management platform; Phase 0 preview'};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="el"><body>{children}</body></html>}
