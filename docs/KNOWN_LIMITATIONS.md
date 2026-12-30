# Known limitations

## Stand-ins, not the real thing

- **Payments are a test mode.** No money can move. The Razorpay adapter has never talked to Razorpay.
- **Email is not sent.** Codes appear at `/dev/mailbox`. No email or SMS provider is connected, and production mode
  refuses to start until one is written.
- **Demo videos are generated patterns,** not real footage.
- **AWS has never been used.** The Terraform is written but has never been planned or applied. CloudFront is untested.

## Not built

- Live streaming, direct messages, stories, native apps, music library, recommendations.
- Copying followers or paid subscribers from Instagram. The SDD rules this out.
- Automatic checks for unsafe content. Every video waits for a person.
- Automatic identity checks. Staff compare details by hand, and no document images are collected.
- Automatic payouts, tax invoices, TDS and GST filing. Statements in the app are not tax invoices.
- Recovery codes for a lost authenticator. An operator has to reset it in the database.
- A second person's approval on payouts and refunds. One finance user can approve and record both.
- Upgrading from one plan to another. Cancel and subscribe again.

## Things to know

- Terms, privacy notice, creator agreement and content policy are drafts for a lawyer.
- The 15% commission is an example from the SDD, not an approved rate.
- Premium video cannot be protected from screen recording without DRM.
- Limits for visitors who are not signed in count per internet address. Indian mobile networks share addresses
  between many people, so raise these from real traffic.
- The default queue checks for work once a second. Measured on the build computer: a 30 second full HD video takes about
  17 seconds to encode into four sizes.
- Tested in Chrome only. Safari and iPhone use the built-in HLS player, and that path is untested.
