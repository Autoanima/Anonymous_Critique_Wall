# Classroom data migration

## Current release boundary

The final snapshot was imported on 2027-01-01 and the migration switch is **on**.
The original Apps Script deployment forwards old URLs to Supabase.
The one-time import gate is closed and its temporary editor helper was removed.
A final full Google Drive workbook backup was created before the switch.

- Supabase project: `crmprxlncvxrpqcqnzhv` (Free organization; existing ClassroomAPP is untouched).
- Edge gateway: `classroom-api`.
- Source Google spreadsheet remains a recovery source until an explicitly requested
  class deletion reaches its seven-day cleanup deadline.
- The import created a full Google Drive workbook backup before copying 10 sheets.
- Initial verification: 213 submissions, 89 peer reviews, 24 accounts, 6 equipment groups.
- This is a versioned database compatibility layer, not yet a full relational
  redesign. It preserves the tested business logic in `gas/Code.gs` and runs it in
  request-local workbooks, with atomic PostgreSQL revision checks for writes.
- Existing classroom password digests and session-signing material are preserved
  server-side. Students do not need to reset their passwords. This uses the
  existing classroom authentication protocol, not Supabase email authentication.

## Security and concurrency

Client roles have no table or database-function access. All store tables use RLS
and deny access to `anon`/`authenticated`; only the Edge service role can access
them. The RLS linter reports `RLS Enabled No Policy` as informational, intentionally:
these are private server tables, not client-readable resources.

The gateway checks authenticated student identity and group membership before
private actions, independently of the domain layer. It never returns account
digests, service keys, migration secrets or R2 credentials. Login limits are stored
in Postgres so they work across separate Edge isolates. Request IDs prevent a
network retry from applying a bonus twice. Upload finalization and the submission
record commit together.

The generated `domain.mjs` must be rebuilt with:

```sh
node scripts/build-supabase-runtime.cjs
```

## R2 storage and cost controls

The **private Standard** bucket is `anonymous-critique-wall-photos` in APAC.
Old photos remain in Drive. Public R2 access stays disabled; browser CORS is not
required because all photo operations go through the authenticated gateway.

Set these secrets on the Supabase Edge project (never in GitHub Pages):

```text
R2_ACCOUNT_ID
R2_BUCKET
R2_ACCESS_KEY_ID
R2_SECRET_ACCESS_KEY
```

The encrypted credentials grant object read/write access to this bucket only.
No reusable R2 URLs or credentials are given to browsers. The gateway validates
size and JPEG signature, writes the photo bytes to R2, and saves only metadata in
Postgres. Reads are proxied and metered; the bucket cannot be listed publicly.

Each student can keep at most three works per assignment, each with its original
and latest revision photo. Excess legacy works remain hidden pending the configured
cleanup date. Both originals and revisions count toward storage limits. The
backend reserves slots and bytes atomically, including pending concurrent uploads.
The final metadata commit checks the limit again under the revision transaction.

Conservative limits: 8,000,000,000 reserved storage bytes; 500,000 writes and
300,000 photo reads per UTC calendar month; 3,000,000,000 response bytes per month
including photo and JSON responses. Stop rather than bypass an unavailable budget
check. Reservations include failed/abandoned objects and do not reset monthly.
Ordinary student deletion frees a photo slot; confirmed permanent class cleanup
also releases the bytes after acknowledged object removal. Hourly private R2
inspection provides a physical-storage floor; a teacher refresh can force it.
The database guard stops uploads at 400 MB. SDK retries are disabled; explicit retries
are metered. Existing photo responses may use the browser cache for one hour.

These are application controls, not a Cloudflare billing guarantee. Other account
usage, dashboard operations, request overhead and provider billing boundaries are
outside this meter. R2 has no account-wide zero-charge hard cap. Supabase remains
on Free; no paid Supabase subscription was enabled.

Photo compression writes a clean EXIF block preserving camera make/model, ISO,
aperture, shutter, focal length and exposure information. It updates orientation
and pixel dimensions and removes stale thumbnails, GPS and serial-number metadata.
Windows Shell verification on a real recompressed fixture reported ISO 800,
FNumber 2.8 and ExposureTime 0.008 seconds (1/125).

## Google bridge and final cutover

The new `gas/SupabaseBridge.gs` handles existing-photo ZIP downloads, Drive file
renaming, roster import and report export. Rename the old `doGet`/`doPost` in the
installed `Code.gs` to `legacyDoGet`/`legacyDoPost` before installing this bridge.
Do not deploy two globally named copies of either entry point.

The bridge authenticates server requests with `ACW_BRIDGE_KEY` in Script
Properties. It is never included in browser code. `ACW_SUPABASE_ACTIVE=1` is now set. Old classroom API links also forward to
Supabase, avoiding two live data stores. The bridge guard was deployed first;
we waited six minutes for old executions, then backed up/imported under the
ScriptLock and activated forwarding before releasing the lock.

1. Verify gateway/R2 uploads, concurrent reservations and download EXIF in a test class.
2. Install/deploy the Google bridge while legacy routing is still active.
3. Pause legacy writes, wait for in-flight submissions to settle, and import a
   final snapshot under the Apps Script lock. Compare row counts and core data.
4. Enable `ACW_SUPABASE_ACTIVE`, close the one-time migration import gate, and
   set `migration-config.js` to `enabled:true` in the published frontend.
5. Verify teacher access, old student logins, public gallery, group actions,
   bonuses, reports, and mixed Drive/R2 ZIP downloads.

Do not blindly switch back to the old workbook after live Supabase writes. Export
the latest Supabase records first, otherwise post-cutover work would be lost.

## Schema recreation

Apply `sql/classroom_store.sql`, then `sql/runtime_store.sql`, then
`sql/photo_limits.sql`, `sql/administration.sql`, `sql/cleanup_schedule.sql`,
`sql/social.sql`, then `sql/academic.sql`, `sql/academic_v2.sql`, then `sql/simulation.sql`
on a new project. Existing project migrations were applied
and verified with the Supabase connector. No credentials are stored in this repo.

## Verification

Academic grading and personal equipment deadlines are described in
[`ACADEMIC.md`](../ACADEMIC.md). The Edge deployment must include `academic.mjs`
alongside the existing seven gateway files. Rebuild `domain.mjs` after GAS edits.

```sh
node tests/academic.test.mjs
node tests/learning.test.cjs
node tests/camera-exif.test.cjs
node tests/supabase-runtime.test.mjs
node tests/supabase-client.test.cjs
node tests/classroom-administration.test.mjs
node tests/classroom-usage.test.cjs
node tests/classroom-cleanup.test.mjs
node tests/legacy-purge.test.cjs
```

Isolated live-project QA passed 30 concurrent registrations, 29 concurrent peer
reviews, exactly-once bonus replay and rejection of another student's session.
Photo QA also passed 30 concurrent real R2 uploads, exact-byte downloads with
EXIF, cross-student upload rejection, six simultaneous reservations limited to
three, and transaction-rollback tests at the storage and operation boundaries.
Disposable QA classes and their uploaded photos have been cleaned from the live
project. Original Config, Accounts, Submissions and Reviews checksums were unchanged.

The mixed Drive/R2 ZIP bridge was verified with two JPEG files; the R2 file
matched the compressed EXIF fixture exactly. Security advisors report only
intentional informational RLS-without-policy notices for service-only tables.

See [ADMINISTRATION.md](ADMINISTRATION.md) for class import, capacity monitoring,
recovery and the required Google cleanup bridge deployment.

Private simulation deployment also includes `simulation.mjs` (nine Edge files in total). See `ACADEMIC.md` for isolation, account setup, signed private images and class-deletion inheritance.
