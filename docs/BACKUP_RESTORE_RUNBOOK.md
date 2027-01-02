# Backup and restore runbook

Status: owner runbook. Nothing in this document has been executed. No Atlas or cloud
backup has been enabled by engineering. Covers roadmap item P0-2 (F-12).

## Decide first (owner)
MongoDB Atlas backups cost money, and the repo cannot enable them for you.

| Option | Cost | What you get | Gap |
| --- | --- | --- | --- |
| Atlas M0 (free) with opt-in backup | Billed once opted in (private preview) | Daily snapshots, last 4 kept | No on-demand snapshot, no point-in-time restore |
| Atlas M10 or higher, Cloud Backup | Paid cluster tier (not ₹0) | Default cloud backup | Point-in-time restore is extra cost |
| Scheduled export (`mongodump`) to storage you control | ₹0 if you use storage you already have | Your own copy, restorable with `mongorestore` | You run and monitor it. Exports contain customer data, so choose storage carefully. |

The ₹0 rule rules out the paid Atlas options. The export option is the only ₹0 path, and it is
still a data-protection decision. Do not put exports in a public repository or an unencrypted bucket.

## Record the objectives
- RPO (how much data you can lose): set in writing by the owner.
- RTO (how long recovery may take): set in writing by the owner.
- Current state: the production cluster tier has not been verified from this repository.

## Restore drill (required before taking customer data)
1. Take a fresh backup or export. Record the time.
2. Restore into a **separate** cluster or database name. Never restore over production.
3. Check: user count, session count, commercial-record count, and that a test user can sign in
   against the restored copy (point a local backend at it, not production).
4. Record the start and finish time. Compare against RTO.
5. Delete the drill cluster or database after the drill.

## Secrets
Any credential for an export or restore belongs in your secret store, not in chat, the repo,
or a workflow file in plaintext.
