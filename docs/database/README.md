# Database

PostgreSQL 18. The source is [`packages/database/schema.prisma`](../../packages/database/schema.prisma) and the
migrations beside it. The first migration also adds rules Prisma cannot express.

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o| Creator : becomes
  User ||--o{ ConsentRecord : gives
  Creator ||--o{ Plan : offers
  Creator ||--o{ Video : uploads
  Creator ||--o| PayoutAccount : "is paid at"
  Creator ||--o{ Payout : requests
  Creator ||--o| Partnership : "managed through"
  Video ||--o| VideoUpload : "comes from"
  Video ||--o{ VideoAsset : "is encoded as"
  Video ||--o{ Comment : has
  Video ||--o{ Like : has
  Video ||--o{ Appeal : has
  User ||--o{ Membership : holds
  Plan ||--o{ Membership : "sold as"
  Membership ||--o| PaymentMandate : "billed by"
  Membership ||--o{ Payment : "paid by"
  Payment ||--o{ Refund : has
  Payment ||--o{ Dispute : has
  LedgerTransaction ||--|{ LedgerEntry : contains
  LedgerAccount ||--o{ LedgerEntry : "is posted to"
```

Rules held by the database itself:

- Ledger transactions must balance when they commit.
- Ledger, audit and moderation rows cannot be changed or deleted.
- One live membership per person and creator.
- Provider event ids, provider payment ids and idempotency keys are unique.

`Job` is the work queue and `WebhookEvent` the payment inbox. `MailboxMessage` is the local stand-in for email.

**Changing the schema:** edit `schema.prisma`, run `pnpm --filter @kreator/database exec prisma migrate dev --name what-changed`,
and commit the new folder. Make changes in two releases when old code still reads a column: add first, remove later.
