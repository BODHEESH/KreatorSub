# Release readiness

**Verdict: release candidate for local use. Not ready for staging sign-off or the public.**

| Gate from the SDD                                | State                                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| Main journeys work in staging                    | BLOCKED. They work locally. There is no staging                                |
| No open critical or high security findings       | PARTLY. None known, no outside review. See open points in `security/README.md` |
| Payment sandbox tests pass                       | BLOCKED. Mock only                                                             |
| Real upload, encoding, HLS and access tests pass | PASS with local storage                                                        |
| Backup restored and checked                      | PASS in CI on Docker. Not done on AWS                                          |
| Monitoring, alerts, runbooks                     | Written. Alerts never fired for real                                           |
| Legal documents reviewed                         | BLOCKED. Drafts only                                                           |
| Production credentials supplied                  | BLOCKED                                                                        |
| Owner approves launch and live payments          | BLOCKED                                                                        |
