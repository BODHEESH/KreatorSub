# What only the owner can do

Nothing below has been bought, applied for or switched on.

## Decide

- [ ] Final name and web address.
- [ ] Commission. The app uses 15% as an example.
- [ ] What content is allowed. The draft policy is strict.
- [ ] How payouts happen, and who approves them.
- [ ] Whether this repository should stay public.

## Approve because it costs money

- [ ] **AWS** (Mumbai): servers, database, Redis, storage, video delivery, firewall. Ask for an estimate at your
      expected traffic first. The Terraform creates billable resources as soon as it is applied.
- [ ] **Razorpay:** business account with Subscriptions turned on, and its fee on each payment.
- [ ] **Email and SMS provider.** SMS in India also needs DLT registration.
- [ ] A domain name.

## Get reviewed by a professional

- [ ] Terms, privacy notice, creator agreement, content policy.
- [ ] GST, TDS and invoicing for a marketplace that pays creators.
- [ ] Data protection duties and handling of identity details.
- [ ] An independent security test before the public can sign up.

## Provide, never by chat or in this repository

- [ ] Razorpay **test** keys and webhook secret, in `.env`, so the sandbox lifecycle can be run.
- [ ] AWS access through a role, and secrets typed into AWS Secrets Manager.

## Approve explicitly

- [ ] First staging deployment.
- [ ] Live payments (`LIVE_PAYMENTS_APPROVED=true`).
- [ ] Public launch.
