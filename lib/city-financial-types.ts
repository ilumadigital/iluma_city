import type { FinancialCurrency, FinancialInstallmentDraft, FinancialMethod } from './city-financial-fields';

export const agreementViews = ['current', 'pending', 'settlement', 'draft', 'final', 'archive'] as const;
export type AgreementView = (typeof agreementViews)[number];
export type AgreementCounts = Record<AgreementView, number>;

export type FinancialAgreement = {
  attention?: 'proposal' | 'settlement' | null;
  original_plan?: FinancialInstallmentDraft[] | null;
  contract_url?:string;source_offer?:string;project?:string;settlement?:string;archived?:boolean;phone?:string;
  id: string;
  client_id: string;
  client_name: string;
  title: string;
  category: string;
  description: string;
  offer_reference: string;
  agreed_on: string;
  starts_on: string | null;
  ends_on: string | null;
  notes: string;
  recipient_email: string | null;
  client_email?: string | null;
  currency: FinancialCurrency;
  net_cents: string;
  vat_cents: string;
  total_cents: string;
  paid_cents: string;
  vat_included: boolean;
  vat_rate_bps?: number | null;
  finalized_at: string | null;
  draft_plan: FinancialInstallmentDraft[];
  version: number;
};

export type FinancialReceivable = {
  invoice_marks?: string[];
  last_email_id?:string|null;
  issued_on?:string;movements?:string;
  held:boolean;
  id: string;
  agreement_id: string;
  ordinal: number;
  historical?: boolean;
  last_received_on?: string | null;
  label: string;
  amount_cents: string;
  paid_cents: string;
  due_on: string | null;
  activate_on: string | null;
  milestone: string;
  description: string;
  notes: string;
  request_id: string | null;
  payment_url: string | null;
  document_id: string | null;
  email_status: string | null;
};

export type FinancialPayment = {
  invoice_marks?: string[];
  nexi: boolean;
  id: string;
  currency: FinancialCurrency;
  amount_cents: string;
  allocated_cents: string;
  received_on: string;
  method: FinancialMethod;
  reference: string;
  notes: string;
  reversed_payment_id: string | null;
  reversed: boolean;
  document_id: string | null;
  email_status: string | null;
};

export type FinancialTotals = {
  currency: FinancialCurrency;
  agreed_cents: string;
  paid_cents: string;
  open_cents: string;
  future_cents: string;
  collected_cents: string;
  credit_cents: string;
};

export type FinancialWorkspace = {
  agreements: FinancialAgreement[];
  counts: AgreementCounts;
  matches: number;
  receivables: FinancialReceivable[];
  payments: FinancialPayment[];
  totals: FinancialTotals[];
  more: boolean;
  organizationId: string;
  publicLinks: boolean;
  canSendSms?: boolean;
  testPaymentLinkRecipient?: string | null;
};
