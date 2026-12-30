# Test report

Run on 31 December 2026 on Windows 11 with Node 26, PostgreSQL 18.4 and Chrome, and on GitHub's Ubuntu runners.

## Results

| Check                                                                    | Command                                            | Result                                         |
| ------------------------------------------------------------------------ | -------------------------------------------------- | ---------------------------------------------- |
| Production build of all apps                                             | `pnpm build`                                       | PASS                                           |
| Lint, types, formatting                                                  | `pnpm lint`, `pnpm typecheck`, `pnpm format:check` | PASS                                           |
| Unit                                                                     | `pnpm test`                                        | PASS, 39 tests                                 |
| API, database, money, video                                              | `pnpm test:integration`                            | PASS, 52 tests                                 |
| S3 adapter (mock server) and BullMQ (real Redis)                         | same command, in CI                                | PASS, 2 tests. Skipped locally: no Redis there |
| Browser, desktop and phone sizes                                         | `pnpm test:e2e`                                    | PASS, 23 tests, locally and in CI              |
| First start from nothing, and a second start                             | `start-kreatorsub.cmd`                             | PASS                                           |
| Containers with Redis, demo videos encoded inside them, playback checked | CI job `containers`                                | PASS                                           |
| Database backup, restore and comparison                                  | `scripts/restore-drill.sh`, CI job `containers`    | PASS on Docker                                 |
| Terraform format and validation                                          | CI job `infrastructure`                            | PASS. Never planned or applied                 |
| Known holes in dependencies                                              | `pnpm audit --prod`                                | PASS. Two high advisories found and updated    |
| Load, 50 people for 20 seconds                                           | `pnpm test:load 50 20` with limits raised          | 24,219 replies, none failed. 95% under 61 ms   |
| Razorpay sandbox                                                         | none                                               | BLOCKED: needs the owner's test keys           |
| CloudFront, S3 and AWS for real                                          | none                                               | BLOCKED: needs an account and approval         |
| Safari, iPhone, Android devices                                          | none                                               | NOT RUN                                        |
| Outside security test                                                    | none                                               | NOT RUN                                        |

The load figure is for one computer serving itself with a tiny database. It is not a capacity estimate.

## What the journey test covers

Sign up, confirm email, apply as a creator, add a plan, staff approval, upload a real MP4 in parts, encode, staff review,
a second person signs up, sees the reel locked, pays in test mode, and watches it. The creator then sees ₹126.65 from a
₹149 sale. It runs in about 10 seconds.

## Sample video result

A generated 11 second 540×960 MP4 becomes two HLS sizes (360p, 540p) with clear and blurred posters. A 30 second
1080×1920 video becomes four sizes in 17 seconds on 4 threads.

## Bugs these tests found, now fixed

1. Stored times drifted 5:30 on a computer set to India time, so two workers could take the same video.
2. Billing continued after a full refund or an account deletion. It now stops, with retries.
3. Pressing down quickly in the feed swallowed presses.
4. A paying member lost access between the period ending and the renewal event arriving.
5. A job that failed very quickly could wait a minute for its retry when using Redis.
6. Two packages used by the Prisma command-line tool had known high severity holes. Both were updated.
