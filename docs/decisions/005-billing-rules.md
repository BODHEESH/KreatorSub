# 005: Billing rules

- A plan price never changes. Subscribers agreed to it, and their payment mandate is for that amount.
- Cancelling keeps access until the paid month ends.
- A failed renewal keeps access for 3 days (a setting), then the membership expires.
- A full refund or a lost dispute ends access at once.
- Billing stops whenever access stops: refunds, lost disputes, deleted accounts, duplicate checkouts, and suspended
  creators. The API retries the provider every 30 seconds until it confirms.
- Suspending a creator therefore ends renewals for every subscriber, even if the suspension is lifted later. Charging
  people for a page they cannot open seemed worse.
- One live membership per person and creator, enforced by a unique index.
