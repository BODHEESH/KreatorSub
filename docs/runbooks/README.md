# Runbooks

Start at **Admin, Overview**: it shows the database, queue, waiting payment events and jobs that gave up. Every API
reply has an `X-Correlation-Id`. Search the logs for it.

## Videos are stuck in processing

1. Is a worker running? A worker that died is replaced automatically: its job is picked up when the 20 minute lease ends.
2. "Jobs given up" on the overview lists jobs that failed 4 times, with the error. Fix the cause and press retry.
3. A growing wait with healthy workers means too few workers. Add one.

## Payment events are waiting

1. **Admin, Reconciliation** lists each waiting event and its last error. They are retried every 30 seconds, 10 times.
2. "Charged amount does not match" means the provider plan and ours differ. Do not force it. Compare both first.
3. After fixing the cause, allow more tries: `UPDATE "WebhookEvent" SET attempts = 0 WHERE id = '…';`

## The books do not balance, or a payment is missing from the ledger

Stop payouts. The database refuses unbalanced entries, so this means someone changed data directly or restored a partial
copy. Compare with the provider's report on the Reconciliation page. Correct it with a new entry, never an edit.

## Payment provider is down

New checkouts show an error and charge nobody. Existing members keep access until their period ends, plus one day for a
late renewal event. Refunds that were not confirmed stay pending: check the provider's dashboard before trying again.

## Redis is down

Rate limits continue per server. With `bullmq`, jobs wait in PostgreSQL and are sent again when Redis returns.

## Harmful content is live

**Admin, Moderation**, reject the video. It leaves the feed at once. People already watching lose it within 10 minutes. To
take down everything from one creator, suspend them on the Creators page. Remember that this ends their renewals.

## A secret leaked

| Secret                              | Effect of replacing it                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`                    | Everyone is signed out                                                                      |
| `MEDIA_SIGNING_KEY`, CloudFront key | Playing videos stop for a moment                                                            |
| Razorpay keys                       | Replace in the dashboard first. Events signed with the old secret are refused               |
| `DATA_ENCRYPTION_KEY`               | **Stored UPI IDs, identity details and authenticators become unreadable.** Re-encrypt first |

## Someone lost their authenticator

Confirm who they are another way. Then clear it and record why:
`UPDATE "User" SET "totpEnabledAt" = NULL, "totpSecretEnc" = NULL WHERE email = '…';`

## Backup and restore

- `sh scripts/restore-drill.sh` backs up the Compose database, restores it next to the original and compares the two.
  CI runs it on every push.
- On AWS, RDS keeps 14 days of point-in-time backups (3 in staging). Restore to a **new** instance, check the ledger
  balances, then switch `DATABASE_URL`. Practise this in staging before launch.
- After any restore, compare provider payments since the backup time with ours before allowing payouts.
- Back up `DATA_ENCRYPTION_KEY` separately. Without it a restored database cannot read encrypted fields.
