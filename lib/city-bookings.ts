import 'server-only';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import { appointment, calendarItemId } from './city-calendar';
import { savedMeetings } from './city-lead-meetings';

export function bookingTarget(input: Record<string, unknown>) {
  const client = input?.client !== undefined;
  const id = client ? input.client : input?.lead;
  if (
    (client && input.lead !== undefined) ||
    typeof id !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  )
    throw new CityAccessError(400, 'Επίλεξε έναν πελάτη ή ένα lead.');
  return { client, id: id.toLowerCase() };
}

export async function reserveBooking(
  db: PoolClient,
  org: string,
  input: Record<string, unknown>,
  lease: string,
) {
  const target = bookingTarget(input);
  let name: string;
  let clientId: string | null;
  const leadId = target.client ? null : target.id;
  const busy = () => new CityAccessError(409, 'Γίνεται ήδη αποθήκευση συνάντησης.');
  if (leadId) {
    const {
      rows: [lead],
    } = await db.query(
      'SELECT company_name,client_id FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE',
      [org, leadId],
    );
    if (!lead) throw new CityAccessError(404, 'Το lead δεν βρέθηκε.');
    name = lead.company_name;
    clientId = lead.client_id;
    const held = await db.query(
      `INSERT INTO city_crm.calendar_bookings(organization_id,lead_id,lease,expires)
       VALUES($1,$2,$3,now()+interval '90 seconds') ON CONFLICT(organization_id,lead_id)
       DO UPDATE SET lease=EXCLUDED.lease,expires=EXCLUDED.expires WHERE calendar_bookings.expires<=now()`,
      [org, leadId, lease],
    );
    if (!held.rowCount) throw busy();
  } else {
    name = '';
    clientId = target.id;
  }
  // Serialize both entry points once a lead has been linked to a client.
  if (clientId) {
    const {
      rows: [client],
    } = await db.query(
      'SELECT name FROM city_crm.clients WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE',
      [org, clientId],
    );
    if (!client) throw new CityAccessError(404, 'Ο πελάτης δεν βρέθηκε.');
    if (!leadId) name = client.name;
    const held = await db.query(
      `INSERT INTO city_crm.client_bookings(organization_id,client_id,lease,expires)
       VALUES($1,$2,$3,now()+interval '90 seconds') ON CONFLICT(organization_id,client_id)
       DO UPDATE SET lease=EXCLUDED.lease,expires=EXCLUDED.expires WHERE client_bookings.expires<=now()`,
      [org, clientId, lease],
    );
    if (!held.rowCount) throw busy();
  }
  const eventFor = (attempt: number) =>
    appointment({ ...input, lead: leadId, client: target.client ? clientId : null }, org, name, attempt);
  const event = eventFor(0);
  const id = calendarItemId(event.id);
  const key = clientId || target.id;
  const snapshots = await savedMeetings(db, org, [key], clientId ? 'client' : 'lead');
  if (!snapshots.connection)
    throw new CityAccessError(409, 'Σύνδεσε το sales@iluma.gr στις Ρυθμίσεις → Διασυνδέσεις.');
  return { leadId, clientId, event, id, key, snapshots, eventFor };
}

type Reservation = Awaited<ReturnType<typeof reserveBooking>>;

// Google retains the IDs of deleted events. Advance only through cancellations
// confirmed by Google, never on a timeout or during an ordinary request retry.
export async function bookingSlot(db: PoolClient, org: string, reservation: Reservation) {
  const { eventFor, snapshots } = reservation;
  for (let attempt = 0; ; attempt++) {
    const event = attempt ? eventFor(attempt) : reservation.event;
    const id = calendarItemId(event.id);
    const {
      rows: [state],
    } = await db.query(
      `SELECT
         EXISTS (SELECT 1 FROM city_crm.calendar_removals
           WHERE organization_id=$1 AND kind='calendar' AND target=$2) AS removed,
         EXISTS (SELECT 1 FROM city_crm.work_items w
           JOIN city_crm.work_history h ON (h.organization_id,h.item_id,h.version)=(w.organization_id,w.id,w.version)
           WHERE w.organization_id=$1 AND w.id=$2 AND w.kind='calendar' AND w.stage='Ακυρώθηκε'
             AND w.archived AND h.snapshot->>'cancelled_by'='google') AS cancelled
       FROM city_crm.calendar_connection WHERE organization_id=$1 AND updated_at::text=$3`,
      [org, id, snapshots.connection.revision],
    );
    if (!state) throw new CityAccessError(409, 'Η σύνδεση του Calendar άλλαξε. Δοκίμασε ξανά.');
    if (state.removed) throw new CityAccessError(409, 'Αυτή η ώρα έχει ήδη διαγραφεί. Επίλεξε άλλη ώρα.');
    if (!state.cancelled) return { event, id, attempt };
  }
}

export async function releaseBooking(
  db: PoolClient,
  org: string,
  booking: Pick<Awaited<ReturnType<typeof reserveBooking>>, 'leadId' | 'clientId'>,
  lease: string,
) {
  if (booking.leadId)
    await db.query(
      'UPDATE city_crm.calendar_bookings SET expires=now() WHERE organization_id=$1 AND lead_id=$2 AND lease=$3',
      [org, booking.leadId, lease],
    );
  if (booking.clientId)
    await db.query(
      'UPDATE city_crm.client_bookings SET expires=now() WHERE organization_id=$1 AND client_id=$2 AND lease=$3',
      [org, booking.clientId, lease],
    );
}
