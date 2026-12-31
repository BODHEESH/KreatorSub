# 007: Smaller choices

- **Database sessions are pinned to UTC.** The driver drops time zones, so on a computer set to India time, job
  leases and stored times drifted by 5:30. A test runs against a database set to `Asia/Kolkata` to keep it fixed.
- **One API, not many services.** Modules can be split later. Nothing needs it now.
- **`packages/contracts` replaces `shared-types` and `utilities`.** There is no `packages/ui`: only one app uses the
  components.
- **The feed is newest first.** Ranking needs real viewing data.
- **Two approvals to go live:** a creator is approved once, and every video is reviewed. Editing an approved caption
  sends the video back to review.
- **Uploads:** 10 to 180 seconds, portrait near 9:16, up to 1080×1920 and 250 MB. Originals are deleted after 7 days.
- **Tasks run in public subnets** behind closed security groups in the Terraform, to avoid paying for NAT gateways.
- **Inline scripts are allowed by the content policy.** Next.js needs them, or a per-request nonce that turns off
  static pages. Worth revisiting before launch.
- **The local app listens on this computer only,** because the demo accounts have a published password.
- **The owner's SDD and execution brief are not in this repository.** It is public and they are planning papers.
- **The local database does not wait for the disk on each save** (`synchronous_commit=off` in the launcher only). A power
  cut can lose the last second of local demo data. Real deployments keep the safe default.
- **Local media is kept in memory** (up to 128 MB). A file deleted by the worker can still be served for about 5 minutes.
