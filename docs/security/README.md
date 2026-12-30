# Security

## Protections in place

| Risk                              | Protection                                                                                      | Tested                      |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------- |
| Stolen passwords                  | scrypt with a salt per user. Login and code attempts are limited                                | Yes, except the login limit |
| Stolen database                   | Session tokens stored as keyed hashes. UPI IDs and identity details encrypted (AES-256-GCM)     | Yes                         |
| Session theft                     | HttpOnly, SameSite cookies. New session at login. All sessions end on password reset            | Yes                         |
| Cross-site requests               | Every write needs a custom header that other sites cannot send                                  | Yes                         |
| Seeing or changing others' data   | Every query is scoped to the signed-in person or creator                                        | Yes, across accounts        |
| Staff misuse                      | Separate moderator, finance and admin roles, authenticator codes, permanent audit log           | Yes                         |
| Forged or repeated payment events | Signature over exact bytes, unique event ids, row locks                                         | Yes, in parallel            |
| Free access to premium video      | Signed cookie for one video version, 10 minutes                                                 | Yes                         |
| Harmful uploads                   | FFprobe decides the type, strict limits, every video re-encoded, file names never used as paths | Yes                         |
| Path tricks                       | Storage keys are checked against an allow-list pattern                                          | Yes                         |
| SQL injection and XSS             | Parameterised queries. React escaping and a content policy                                      | By design                   |
| Leaked secrets                    | Settings errors name the key, not the value. Logs hold paths without queries                    | Partly                      |
| Known holes in dependencies       | CI fails on any high severity advisory in what we ship                                          | Yes                         |

## Open points

1. The content policy allows inline scripts, which Next.js needs. It weakens protection against injected scripts.
2. No recovery codes for authenticators.
3. One finance person can approve and record a payout alone.
4. FFmpeg runs in the worker container without a further sandbox. It is given no payment keys only if you split the
   secrets: the Terraform currently shares one secret list between API and worker.
5. No outside security test has been done.

## Data kept

Original uploads 7 days, codes 2 days, viewing events 90 days. Deleted accounts are erased after a 14 day wait.
Payment and ledger rows stay without the name or email. Confirm these periods with a lawyer.
