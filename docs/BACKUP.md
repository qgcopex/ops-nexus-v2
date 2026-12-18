# OPS Nexus backups (free plan)

The free Supabase plan has no backups and pauses a database after 7 days with no use.
The GitHub workflow `.github/workflows/backup.yml` covers both, at no cost:

- **Every day, 2:00 AM Manila:** a small check that uses the database, so it never counts as idle.
- **Every Sunday, 2:00 AM Manila (or whenever you press Run workflow):** a full backup.
  - Database: `roles.sql`, `schema.sql`, `data.sql` (all tables, logins, signatures, everything).
  - Uploaded files: the SOP / knowledge base documents in Storage.
  - Packed as `ops-nexus-backup-YYYY-MM-DD.zip`, kept on GitHub for 90 days (about 13 weekly copies).

## One-time setup (Admin)

1. **Database connection string.** Supabase dashboard > project *ops-nexus-v2* > **Connect** (top bar) >
   **Session pooler** > copy the URI. Replace `[YOUR-PASSWORD]` with the database password
   (Project Settings > Database > Reset database password, if nobody has it).
2. **Secret key.** Supabase > Project Settings > **API Keys** > Secret keys > create or copy one (`sb_secret_...`).
3. GitHub > repository **ops-nexus-v2** > Settings > Secrets and variables > **Actions** > New repository secret:
   - `SUPABASE_DB_URL` = the connection string from step 1
   - `SUPABASE_SECRET_KEY` = the key from step 2
4. GitHub > **Actions** tab > *Backup and keep awake* > **Run workflow**. It should finish green in a few minutes.

Never paste these two values anywhere else: they give full access to the data.

## Getting a backup

GitHub > Actions > *Backup and keep awake* > open a Sunday run > **Artifacts** > download the zip.
Once a month, save one zip to the company OneDrive / SharePoint folder for operations, so a copy older than 90 days exists.

## If a backup fails

GitHub emails the repository owner when a scheduled run fails. Open the run to see which step failed.
Most common cause: the database password was reset, so update the `SUPABASE_DB_URL` secret.

## If the database was paused

Supabase dashboard > the project shows **Paused** > **Restore project**. It takes a few minutes; no data is lost.

## Restoring (with help)

Restore into the same project (after a bad delete) or a new project (if the project is lost):

```bash
psql "$DB_URL" -f roles.sql
psql "$DB_URL" -f schema.sql     # only for a new, empty project
psql "$DB_URL" -c "SET session_replication_role = replica" -f data.sql
```

Then upload the files in `files/kb-files/` back to the `kb-files` Storage bucket with the same paths.
For a partial restore (e.g. one deleted campaign), load the backup into a spare project and copy only the needed rows.
