# KreatorSub

Short vertical videos with paid creator memberships. Viewers get a full-screen Reels-style feed. Creators upload,
sell monthly memberships and see their earnings. Staff review content, creators and money.

**Status: release candidate for local use. Not ready for the public.** Payments are a labelled test mode, email
stays on this computer, and the legal pages are drafts. See [known limitations](docs/KNOWN_LIMITATIONS.md).

<img src="docs/images/feed-phone.jpg" alt="The feed on a phone" width="220"> <img src="docs/images/feed-desktop.jpg" alt="The feed on a computer" width="600">

## Open it

You need Node 22.12 or newer, pnpm 12 and FFmpeg.

    pnpm install
    pnpm app

On Windows you can double-click `start-kreatorsub.cmd` instead. Then open <http://localhost:3000>. The first start
creates a private PostgreSQL in `.data`, generates secrets in `.env`, and makes 12 demo videos, which takes a few
minutes. Ctrl+C stops everything.

### Demo accounts

These exist only in your local database. The password for all of them is `kreator-demo-2026`.

| Sign in as                                   | To see                                             |
| -------------------------------------------- | -------------------------------------------------- |
| `viewer@demo.local`                          | The feed with no subscriptions, and test checkout  |
| `fan1@demo.local`                            | Unlocked premium reels                             |
| `meera-moves@demo.local`                     | Creator Studio                                     |
| `admin@demo.local`                           | Admin: review, users, payments, payouts, audit log |
| `moderator@demo.local`, `finance@demo.local` | One staff role each                                |

New accounts get their email code at <http://localhost:3000/dev/mailbox>.

## Commands

| Command                                      | What it does                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm app` / `pnpm dev`                      | Run everything, or run with hot reload for the web app                    |
| `pnpm test`                                  | Unit tests (after `pnpm build`)                                           |
| `pnpm test:integration`                      | API, database, money and FFmpeg tests. Needs PostgreSQL (`pnpm db:local`) |
| `pnpm test:e2e`                              | Browser tests. Needs the app running and Chrome                           |
| `pnpm test:load`                             | A short local load check                                                  |
| `pnpm lint`, `pnpm typecheck`, `pnpm format` | Code checks                                                               |
| `pnpm openapi`                               | Regenerate `docs/api/openapi.json`                                        |
| `docker compose up --build`                  | The same platform in containers, with Redis                               |

## Layout

    apps/web        Next.js app: feed, storefronts, studio, admin
    apps/api        NestJS API under /api/v1
    apps/workers    Video processing and scheduled upkeep
    packages/       contracts (rules, request shapes), database, media, config
    infrastructure/ Dockerfile and Terraform for AWS ap-south-1 (never applied)
    tests/          unit, integration, e2e, performance

## Documents

[Final report](docs/FINAL_REPORT.md) · [Owner checklist](docs/OWNER_CHECKLIST.md) · [Known limitations](docs/KNOWN_LIMITATIONS.md) ·
[Test report](docs/QA_REPORT.md) · [Release readiness](docs/DEPLOYMENT_READINESS.md) · [Plan](docs/IMPLEMENTATION_PLAN.md) ·
[Decisions](docs/DECISIONS.md) · [Database](docs/database/README.md) · [Security](docs/security/README.md) ·
[Deployment](docs/deployment/README.md) · [Runbooks](docs/runbooks/README.md) · [API](docs/api/openapi.json)

KreatorSub is an independent project. It is not connected to Instagram or Meta.
