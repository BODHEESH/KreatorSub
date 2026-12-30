# Final report

**Built:** a Reels-style web app with accounts, follows, likes, saves, comments, search, notifications, creator pages,
paid memberships, a creator studio, an admin console with moderation, payments, refunds, payouts, reconciliation and
audit log, a video pipeline, and a double-entry ledger.

| Topic                             | State                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------- |
| Run it                            | `pnpm app`, or double-click `start-kreatorsub.cmd`. Open <http://localhost:3000> |
| Builds                            | Web, API and worker all build for production                                     |
| Tests                             | [QA_REPORT.md](QA_REPORT.md)                                                     |
| Payments                          | **Mock.** Labelled as test mode on the checkout page. No real money              |
| Email and SMS                     | Local mailbox only                                                               |
| Deployment                        | **None.** No cloud account, domain or paid service was used                      |
| Missing credentials and approvals | [OWNER_CHECKLIST.md](OWNER_CHECKLIST.md)                                         |
| Security                          | [security/README.md](security/README.md), with five open points                  |
| Limitations                       | [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)                                     |

It must not be called production-ready while the blocked gates in
[DEPLOYMENT_READINESS.md](DEPLOYMENT_READINESS.md) are open.
