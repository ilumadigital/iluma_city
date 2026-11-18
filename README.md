# ILUMA CITY

**Agency management platform for ILUMA Digital**  
Planned production URL: https://city.iluma.gr

This repository contains the ILUMA CITY application: an original ILUMA-branded implementation of the core workflows demonstrated by the Advon CRM, excluding Chats (handled by BackStage).

## Status

**Phase 0 — UI and architecture foundation. NOT production-ready.**

No changes have been made to the existing Hetzner server, ILUMA Finance or BackStage.

## Scope

Home · Quick Log · Leads · Board · Calendar · To Do · Ideas · Callbacks · Monthly · Renewals · Remaining · Year.

## Safety rules

- Never deploy this initial scaffold publicly without authentication and authorization.
- Preserve ILUMA Finance with verified, off-server, tested backup before retiring containers or volumes.
- Never commit real credentials, customer data, database dumps or .env files.
- Never execute draft ILUMA CITY schema against the legacy Finance database.

The development branch contains the initial scaffold and docs.
