# Progress

## Goal

KreatorSub: a Reels-style short video platform with paid creator memberships. Runs locally with free stand-ins for
every paid service. Built from the owner's SDD and execution brief (kept out of this public repository).

## Done

- 2026-12-31: owner's logo in the menu, sign-in pages, browser tab and phone home screen (originals in `brand/`, web sizes in `apps/web/public/brand/`)
- 2026-12-31: speed: database connections stay open, media served from memory, feed no longer loads twice, next videos wait for the first, pages warmed at start (`scripts/local.mjs`, `packages/media/src/local.ts`)
- 2026-12-31: all four CI jobs run, including backup restore; two vulnerable packages updated (`pnpm-workspace.yaml`)
- 2026-12-31: docs, runbooks, Terraform (validated in CI, never applied), containers, CI
- 2026-12-31: fixed: members locked out between period end and the renewal event (`packages/contracts/src/rules.ts`)
- 2026-12-31: fixed: stored times drifted by 5:30 on a computer in India (`packages/database/src/index.ts`)
- 2026-12-31: fixed: billing now stops when access stops (`stopBilling` in `apps/api/src/payments/webhooks.ts`)
- 2026-12-31: unit, integration, browser and load tests
- 2026-12-31: web app: feed, storefronts, checkout, studio, admin
- 2026-12-31: API, database, ledger, mock payments, video worker, one-command launcher

## Next

1. Owner decisions in `docs/OWNER_CHECKLIST.md`
2. Razorpay test keys, then run the real sandbox lifecycle
3. Email adapter (`MAIL_DRIVER` has only `mailbox`)
4. Test on a real iPhone and Safari
5. Staging on AWS after cost approval
6. Authenticator recovery codes, second approval for payouts

## Decisions

See `docs/DECISIONS.md`. Approaches that failed:

- Running from the USB drive G: is the main speed limit: about 36 ms a read, against 0.2 ms on C:. Moving the project to C: is the remaining fix and needs the owner.
- Redis for Windows was not installed: no trusted build. PostgreSQL holds the queue instead.
- `NODE_ENV` in `.env` breaks `next build`. The launcher sets it.

## Open questions

- The logo says KreatorHub, the app's text says KreatorSub. Which name stays?
- Name and domain, commission rate, content rules, payout approval, and whether the repository stays public
