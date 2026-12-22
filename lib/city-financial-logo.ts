// Customer documents use the original ILUMA Digital Agency PNG, independently of the CRM theme.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export const financialLogo = readFileSync(join(process.cwd(), 'public', 'iluma-agency.png'));
