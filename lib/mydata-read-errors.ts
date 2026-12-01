// Public diagnostic categories only. Never include AADE response bodies,
// XML, headers, credentials, authorization tokens, VAT numbers or URLs.
export type MydataReadErrorCode =
  | 'AADE_AUTH_REJECTED'
  | 'AADE_REQUEST_REJECTED'
  | 'AADE_RATE_LIMITED'
  | 'AADE_SERVICE_UNAVAILABLE'
  | 'AADE_NETWORK_UNAVAILABLE'
  | 'AADE_TIMEOUT'
  | 'AADE_UNEXPECTED_RESPONSE'
  | 'CITY_CREDENTIALS_UNREADABLE'
  | 'CITY_PREVIEW_ERROR';

export class MydataReadError extends Error {
  readonly code: MydataReadErrorCode;
  readonly upstreamStatus: number | null;
  constructor(code: MydataReadErrorCode, upstreamStatus: number | null = null) {
    super(code);
    this.name = 'MydataReadError';
    this.code = code;
    this.upstreamStatus = upstreamStatus;
  }
}

export function categorizeHttpStatus(status: number): MydataReadError {
  if (status === 401 || status === 403) return new MydataReadError('AADE_AUTH_REJECTED',status);
  if (status === 429) return new MydataReadError('AADE_RATE_LIMITED',status);
  if (status >= 500) return new MydataReadError('AADE_SERVICE_UNAVAILABLE',status);
  if (status >= 400) return new MydataReadError('AADE_REQUEST_REJECTED',status);
  return new MydataReadError('AADE_UNEXPECTED_RESPONSE',status);
}

export function safeMydataError(error: unknown): { code: MydataReadErrorCode; message: string; httpStatus: number; aadeHttpStatus: number | null } {
  const diagnosed=error instanceof MydataReadError
    ? error : new MydataReadError('CITY_PREVIEW_ERROR');
  const messages: Record<MydataReadErrorCode,string> = {
    AADE_AUTH_REJECTED: 'Η ΑΑΔΕ απέρριψε την πρόσβαση. Έλεγξε το API Username και το Subscription Key στις Ρυθμίσεις.',
    AADE_REQUEST_REJECTED: 'Η ΑΑΔΕ απέρριψε το αίτημα ανάγνωσης. Χρειάζεται έλεγχος παραμέτρων ή δικαιωμάτων API.',
    AADE_RATE_LIMITED: 'Έχει επιβληθεί προσωρινός περιορισμός αιτημάτων από την ΑΑΔΕ. Δοκίμασε αργότερα.',
    AADE_SERVICE_UNAVAILABLE: 'Η υπηρεσία της ΑΑΔΕ δεν ανταποκρίνεται αυτή τη στιγμή.',
    AADE_NETWORK_UNAVAILABLE: 'Ο διακομιστής CITY δεν μπόρεσε να συνδεθεί με την ΑΑΔΕ.',
    AADE_TIMEOUT: 'Η ΑΑΔΕ δεν απάντησε εγκαίρως στην ανάγνωση.',
    AADE_UNEXPECTED_RESPONSE: 'Η ΑΑΔΕ επέστρεψε απάντηση που δεν αναγνωρίζει ακόμη το CITY.',
    CITY_CREDENTIALS_UNREADABLE: 'Το CITY δεν μπόρεσε να αποκρυπτογραφήσει τις αποθηκευμένες ρυθμίσεις myDATA.',
    CITY_PREVIEW_ERROR: 'Η υπηρεσία προεπισκόπησης του CITY δεν είναι προσωρινά διαθέσιμη.'
  };
  const httpStatus=diagnosed.code==='AADE_RATE_LIMITED'?429:
    diagnosed.code==='AADE_TIMEOUT'?504:
    (diagnosed.code==='CITY_CREDENTIALS_UNREADABLE'||diagnosed.code==='CITY_PREVIEW_ERROR')?503:502;
  return {code:diagnosed.code,message:messages[diagnosed.code],httpStatus,aadeHttpStatus:diagnosed.upstreamStatus};
}
