# 001: Jobs live in PostgreSQL

The SDD names BullMQ on Redis. Every job is instead a row in the `Job` table, written in the same transaction as the
change that caused it. A worker claims rows with `FOR UPDATE SKIP LOCKED` and a 20 minute lease.

- **Why:** a finished upload and its processing job can never disagree, and losing Redis loses nothing. It also lets
  the platform run on a computer with no Redis.
- **BullMQ:** with `QUEUE_DRIVER=bullmq` a relay passes the same rows to Redis for faster delivery. The row stays the
  record, and the worker still claims it before running. Docker Compose and the Terraform use this mode.
- **Cost:** the default driver polls once a second. That is fine for the first thousands of uploads a day.
