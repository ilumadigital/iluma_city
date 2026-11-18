# ILUMA CITY — Phase 0 Feature Parity Matrix

Source: user-provided Advon demo screenshots and HTML reference (18 Nov 2026). Purpose: business-level functional parity; **not** source-code duplication.

| Module | Must-have interactions | Acceptance evidence | Phase |
| --- | --- | --- | --- |
| Home | Today modal, meetings, reminders, ASAP, calls goal, KPIs, cash forecast, quick navigation | Live underlying module actions reflected exactly once; overdue reminders persist | 6 |
| Quick Log | Booked / SMS-Email / No / No Answer, date/source, day history, undo, stats | One outcome logs an activity and updates relevant lead and calendar without double count | 3 |
| Leads | CSV import, validation, dedup, search/filter, lead origin, call outcomes, retry queue | 100-row fixture imported reliably; duplicate policies tested | 3 |
| Board | Booked, Making changes, Need info, Building, Draft Review, Waiting Payment, Paid, Thinking, Lost, drag/drop, extras, deposits | Stage transitions preserve history; balance recalculates | 4–5 |
| Calendar | Weekly & monthly views, add/edit meeting, outcomes (Won/Thinking/Lost/No show), linked clients | Change reflected in Board, Home and stats | 4 |
| To Do | Multiple categories, task priority, drag/drop, due date, done, quick edit | Categories and reorder survive reload and concurrent edits | 4 |
| Ideas | Someday, Next up, Doing, Done, priority | Full CRUD, reorder, stage transitions persist | 4 |
| Callbacks | Call First, warm, scheduled, overdue, months, called and callbacks | No overdue disappears except via resolution or reschedule | 3 |
| Monthly | Recurring subscriptions, year matrix, paid by month, costs/expenses | Sum of payments matches ledger and month/year totals | 5 |
| Renewals | Year overview, overdue, coming, renewed, lost, restore, change date/value | Status transitions and collected values consistent | 5 |
| Remaining | Partial payments, due balances, flags, loss/write-off, restore | No paid/owed amount double-counted across modules | 5 |
| Year | Monthly KPIs, targets, generated/collected/expenses, net, charts, PDF export | Reconciles with charge/payment/expense ledger | 5–6 |
| Shared | Full-text search, light/dark, multiuser roles, export/import, audit log, backup/restore, session lifecycle | Permissions enforced server-side and tested | 2–7 |
| BackStage | Deep link to existing platform, optional account matching after API audit | Existing chats unaffected; no new chat system | 6 |

## Exclusions
- No new Chats functionality. BackStage remains the source of truth for customer communications.
- No scraping integration until source and allowed data-use route are confirmed.
- No external billing provider/automated financial settlement without explicit specification.

## Critical business rules to finalize before financial coding
1. Separate **contract value**, **billed amounts**, **cash collected**, **remaining balance**, **written off** and **costs**.
2. Every payment has a dedicated immutable ledger record; reversal creates a corrective event with audit trail.
3. Monthly subscriptions and annual renewals should not count as revenue before the selected recognition rule is defined.
4. Date/time logic follows `Europe/Athens`, currency EUR (store integer cents), with explicit financial period cutoffs.
5. A client may have multiple contacts, opportunities, invoices/charges, subscriptions and production projects.
6. The Home and Year screens read derived totals from the same ledger—not manually maintained counters.

## Definition of done for every module
- Validations, empty/loading/error states, keyboard/mobile behavior, audit logging, role checks, accessibility, API tests, E2E happy/edge path, and shared KPI reconciliation.

## Parity verification notes
- This matrix is an **initial feature inventory**, not yet an exhaustive mapping of the demo's thousands of lines of JavaScript or third-party integrations.
- A full click-by-click regression checklist is required during Phase 0 before claiming 1:1 feature parity.