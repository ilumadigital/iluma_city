// PDFKit accepts PNG. Use the same light-background asset as the email template.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export const financialLogo = readFileSync(join(process.cwd(),'public','iluma-city-wh.png'));
export const financialIcon = readFileSync(join(process.cwd(),'public','cityfavicon.png'));
