# 002: Local stand-ins, nothing paid

The owner asked for no paid services without approval. Each outside service has an adapter and a free stand-in.

| Service            | Stand-in                                                      | Real adapter                                         |
| ------------------ | ------------------------------------------------------------- | ---------------------------------------------------- |
| S3                 | Files in `.data/storage`, with signed part uploads            | Written. CI runs it against an S3-compatible mock    |
| CloudFront         | API route that checks a signed, expiring, single-video cookie | Written. Signature checked in unit tests only        |
| Razorpay           | Mock provider that signs its events                           | Written from public docs. Never run against Razorpay |
| Email and SMS      | Messages kept in the database, shown at `/dev/mailbox`        | Not written                                          |
| Docker, PostgreSQL | Embedded PostgreSQL 18 started by `pnpm app`                  | Compose file, run in CI                              |

`APP_ENV=production` refuses to start with any stand-in switched on.
