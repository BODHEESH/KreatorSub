# 003: Money

- Amounts are whole paise. No fractions are ever stored.
- Every movement is a double-entry ledger transaction: charge, refund, dispute, payout, settlement.
- The database enforces it. Triggers refuse unbalanced transactions and any edit or deletion of ledger rows.
- Commission is 15% by default (`1500` basis points), is **not approved by the owner**, and is copied onto each
  membership when it starts. Changing the setting affects new memberships only.
- Refunds return commission in proportion. The last refund takes the remainder, so a series always sums exactly.
- Payment provider fees and the GST on them are recorded separately and paid by the platform.
- Payouts are decided by a person and sent by a person at the bank. The app only records them.
