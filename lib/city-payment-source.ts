// The outer financial_payments row is aliased as p. Link settled gateway
// entries by ledger key, and protect historical Nexi references as well.
export const nexiPaymentSql = `(
  coalesce(p.reference ILIKE 'Nexi % / %',false) OR p.id::text IN (
    SELECT h.after_state->>'paymentId' FROM city_crm.financial_changes h
    JOIN city_crm.nexi_live_attempts n
      ON n.organization_id=h.organization_id AND n.ledger_key=h.idempotency_key
    WHERE h.organization_id=$1 AND h.action='collect'
      AND h.after_state->>'paymentId' IS NOT NULL AND n.operation_id IS NOT NULL
  )
)`;
