# Classroom data migration

## Current release boundary

The existing GitHub Pages release still uses Google Apps Script. The migration
switch in `migration-config.js` is deliberately **off** until R2 is connected and
the final snapshot is imported. Do not enable it just because the database exists.

- Supabase project: `crmprxlncvxrpqcqnzhv` (Free organization; existing ClassroomAPP is untouched).
- Edge gateway: `classroom-api`.
- Source Google spreadsheet remains an unchanged recovery source.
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

## R2 setup still required

Create a **private** Standard R2 bucket for new photos. Do not copy existing Drive
photos or make the bucket public. Configure its CORS from `R2-CORS.json` and a
seven-day lifecycle expiry for the `pending/` prefix only. Never apply that expiry
to `photos/`.

Set these secrets on the Supabase Edge project (never in GitHub Pages):

```text
R2_ACCOUNT_ID
R2_BUCKET
R2_ACCESS_KEY_ID
R2_SECRET_ACCESS_KEY
```

Use bucket-scoped object read/write credentials. The API creates short-lived
signed upload URLs. Browser uploads go directly to R2; the database receives only
metadata. The gateway verifies size and JPEG signature before copying the pending
object into the immutable `photos/` location. Reads use signed GET URLs; there is
no public bucket listing.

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
Properties. It is never included in browser code. `ACW_SUPABASE_ACTIVE` remains
unset until all acceptance checks pass. Once enabled, old classroom API links
also forward to Supabase, avoiding two live data stores.

1. Verify R2 direct upload, concurrent uploads and download EXIF in a test class.
2. Install/deploy the Google bridge while legacy routing is still active.
3. Pause legacy writes, wait for in-flight submissions to settle, and import a
   final snapshot under the Apps Script lock. Compare row counts and core data.
4. Enable `ACW_SUPABASE_ACTIVE`, close the one-time migration import gate, and
   set `migration-config.js` to `enabled:true` in the published frontend.
5. Verify teacher access, old student logins, public gallery, group actions,
   bonuses, reports, and mixed Drive/R2 ZIP downloads.

Do not blindly switch back to the old workbook after live Supabase writes. Export
the latest Supabase records first, otherwise post-cutover work would be lost.

## Verification

```sh
node tests/learning.test.cjs
node tests/camera-exif.test.cjs
node tests/supabase-runtime.test.mjs
```

Isolated live-project QA passed 30 concurrent registrations, 29 concurrent peer
reviews, exactly-once bonus replay and rejection of another student's session.
QA class sheets were removed after verification. Real photo concurrency still
requires the user's Cloudflare connection and is not claimed as tested yet.
