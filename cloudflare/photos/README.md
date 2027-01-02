# Private photo delivery

Production deployed 2027-01-02. PHOTOS is bound to the private R2 bucket.
The public development URL remains disabled. Frontend is published on Pages.
Live checks: anonymous gallery/work/photo denied, valid Cloudflare JPEG response
with private/no-store, old management and photo grants denied after logout,
private student likes/dismissals persisted, atomic read ceiling denied inside a
rolled-back test transaction. A private test upload preserved ISO 800, f/2.8,
1/125 s through server extraction and gallery data; the test work was removed.
Mobile gesture/category behavior and original EXIF preservation have unit tests.

`acw-photos` requires only the existing `anonymous-critique-wall-photos` R2
bucket binding named `PHOTOS`. Its code performs GET only; never enable public
bucket access. No R2 or Supabase service key is included in Worker code.

Each GET forwards a signed five-minute photo ticket to classroom-api. The API
checks signature, logout epoch, deletion, live references, visibility and the
atomic read/traffic budget before authorizing one R2 read. Cloudflare sends the
photo bytes. Supabase returns only permission metadata. No shared/public cache.

Deployment order: bind bucket and deploy Worker, add photo_camera.sql, deploy
all classroom-api modules (including camera.mjs and camera-exif.mjs), then
publish frontend. Verify anonymous rejection, valid private test photo,
tampered/expired/revoked tickets, budget denial, teacher logout and uploads.
Do not publish frontend or API before the Worker is ready.

Existing Drive photos remain on Drive, as agreed for legacy material. Existing
Google sharing permissions are not changed by application login protection.
The direct Cloudflare path covers R2 originals and revisions. The upload path
continues through the authenticated Supabase upload reservation API.

Workers Free stops requests at its daily limit. Existing application storage,
monthly read/write/egress and database guards are preserved; this cannot impose
a provider-wide spending cap on unrelated account usage.
