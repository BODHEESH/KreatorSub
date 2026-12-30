# Deployment

**Nothing has been deployed.** This is the path to a staging site once the owner approves the cost.

1. Create an encrypted, versioned S3 bucket for Terraform state. Write its name in `environments/staging.backend.hcl`.
2. Request two certificates in ACM: the app's in `ap-south-1`, the media host's in `us-east-1`. The two hosts must share
   a parent domain (`app.staging.example.com` and `media.staging.example.com`), or playback cookies will not work.
3. Make a playback key pair: `openssl genrsa -out playback.pem 2048` and `openssl rsa -pubout -in playback.pem`.
   The public half goes in the variables. The private half goes only into Secrets Manager.
4. Copy `staging.tfvars.example` to `staging.tfvars` and fill it in.
5. `terraform init -backend-config=environments/staging.backend.hcl`, then `terraform plan -var-file=environments/staging.tfvars`.
   **Read the plan and its cost. Get the owner's approval before `terraform apply`.** Services will not become healthy
   until steps 6 and 7 are done.
6. Fill the app secret as one JSON object: `DATABASE_URL` (with `sslmode=require`), `SESSION_SECRET`,
   `DATA_ENCRYPTION_KEY`, `MEDIA_SIGNING_KEY`, `CLOUDFRONT_PRIVATE_KEY`, `MOCK_WEBHOOK_SECRET`.
7. Build and push four images from `infrastructure/docker/Dockerfile` (`--target migrate|api|worker|web`), tagged with the
   commit. Give the `web` build `CLOUDFRONT_DOMAIN` and `S3_UPLOAD_BUCKET`, because its content policy is fixed at build time.
8. Run the `migrate` task and wait for it to finish. Then let the services start.
9. Point the two DNS names at the `app_dns_target` and `media_dns_target` outputs.
10. Upload a real phone video and watch it on a phone. Check `/api/v1/health/ready`.

**Staging must not be open to the public:** it uses test payments and keeps login codes in its database. Production
also needs an email adapter to be written. The app refuses to start without one.

**Going back:** run the previous `image_tag`. Migrations are not reversed, so keep each one compatible with the
release before it.

## Settings by environment

| Setting                  | Local             | Staging                       | Production                  |
| ------------------------ | ----------------- | ----------------------------- | --------------------------- |
| `APP_ENV`                | local             | staging                       | production                  |
| `PAYMENT_PROVIDER`       | mock              | mock, then razorpay test keys | razorpay                    |
| `STORAGE_DRIVER`         | local             | s3                            | s3                          |
| `QUEUE_DRIVER`           | postgres          | bullmq                        | bullmq                      |
| `MAIL_DRIVER`            | mailbox           | mailbox                       | a real one, not written yet |
| `ADMIN_MFA_REQUIRED`     | false in the demo | true                          | true, enforced              |
| `LIVE_PAYMENTS_APPROVED` | false             | false                         | owner sets it               |

Every setting is listed in [`.env.example`](../../.env.example).
