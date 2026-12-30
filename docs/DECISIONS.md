# Decisions

Each record says what was chosen and why, and marks where it differs from the design document (SDD).

| #                                           | Decision                                                                     | Differs from the SDD |
| ------------------------------------------- | ---------------------------------------------------------------------------- | -------------------- |
| [001](decisions/001-queue-in-postgres.md)   | Jobs live in PostgreSQL. BullMQ is optional delivery on top                  | Yes                  |
| [002](decisions/002-local-stand-ins.md)     | Local stand-ins for S3, CloudFront, email and payments                       | Expected by the SDD  |
| [003](decisions/003-money.md)               | Integer paise, double-entry ledger, rules enforced by the database           | Adds detail          |
| [004](decisions/004-access-and-playback.md) | Access comes only from verified payment events. Playback uses signed cookies | No                   |
| [005](decisions/005-billing-rules.md)       | Fixed prices, monthly terms, grace period, when billing stops                | Adds detail          |
| [006](decisions/006-look-and-feel.md)       | Layout and gestures like Instagram Reels, own name and logo                  | Owner request        |
| [007](decisions/007-smaller-choices.md)     | Smaller choices, one line each                                               | Some                 |
