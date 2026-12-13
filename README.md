# Getting Started with Create React App

This project was bootstrapped with [Create React App](https://github.com/facebook/create-react-app).

## Mobile App Check monitoring

The `/api` middleware verifies Firebase App Check tokens supplied by mobile
clients using the server's Firebase Admin project. It logs structured
`app_check_monitor` events, but never denies a request. Events marked
`mobile-claimed` come from an untrusted request header and do not establish
client identity. Unmarked requests without a token (including older mobile
versions and web clients) are not logged, and must not be interpreted as
verified. Logs contain no token, request body, or URL. `verification_failed`
also includes infrastructure and configuration errors, not just bad tokens.

Register the Android and iOS apps in the same Firebase project before rollout;
see the mobile README for device setup and validation. Monitor verified app IDs
and failure rates on real devices, then separately design endpoint-specific
enforcement, app-ID allowlisting, compatibility, and a rollback before
blocking anything. App Check does not establish user identity or stop one
person from using multiple devices or accounts.

## QR flyer downloads

When creating a QR flyer, choose **Custom URL** or **Default: Jetso company page**.
The destination type is locked at publication. A Jetso URL is also locked so
printed QR codes keep working. Existing QR flyers keep their current behavior.

A Jetso QR is an ordinary HTTPS company link. Scanning it with the phone camera
or while signed out opens the public page without paying a reward. A signed-in
scan in the updated app opens the same page with **Claim Reward**. The button
returns to the app, which submits the claim for the same account. The scan
session expires after 10 minutes, and the wallet can be credited only once per
account per flyer. A static QR does not verify physical presence.

For deployment, use the same HTTPS Jetso origin for the portal API
(`JETSO_SITE_URL`), portal build (`REACT_APP_JETSO_SITE_URL`), and Jetso
(`PUBLIC_SITE_URL`); the default origin is `https://jetso.mailaverse.io`.
Jetso and the portal API must share the Firestore database. Enable a Firestore
TTL policy on `jetsoScanRewardSessions.expiresAt` to clean up expired sessions.
Both reward requests require a valid Firebase App Check token; verify this
flow with production-configured iOS and Android builds before publishing.

In the QR flyer creation flow, select **Proceed to QR Code** to customize
the border titles, QR color, dot and corner styles, and center image. The
company icon is used by default when available; you can also upload a PNG,
JPEG, or WebP up to 5 MB or choose no image. **Download PNG** saves the
current preview as a 768 × 768 image. Use a dark color and scan the preview
before printing. These settings are kept during creation, not saved on the
published flyer.

The border is rendered using a local `qr-code-styling` SVG extension. No
commercial border plugin or license key is needed.

## Available Scripts

In the project directory, you can run:

### `npm start`

Runs the app in the development mode.\
Open [http://localhost:3000](http://localhost:3000) to view it in your browser.

The page will reload when you make changes.\
You may also see any lint errors in the console.

### `npm test`

Runs all server tests in `test` and frontend Jest tests in `test/frontend` once.
For focused runs, use `node --test test/example.test.js` or
`npm run test:frontend -- --watchAll=false --runInBand test/frontend/path/to/example.test.js`.
Arguments passed to `npm test` apply to the frontend suite; the server suite always
runs in full. Run `npm run test:frontend` to use Jest's interactive watch mode.

See the section about [running tests](https://facebook.github.io/create-react-app/docs/running-tests) for more information.

### `npm run build`

Builds the app for production to the `build` folder.\
It correctly bundles React in production mode and optimizes the build for the best performance.

The build is minified and the filenames include the hashes.\
Your app is ready to be deployed!

See the section about [deployment](https://facebook.github.io/create-react-app/docs/deployment) for more information.

### `npm run eject`

**Note: this is a one-way operation. Once you `eject`, you can't go back!**

If you aren't satisfied with the build tool and configuration choices, you can `eject` at any time. This command will remove the single build dependency from your project.

Instead, it will copy all the configuration files and the transitive dependencies (webpack, Babel, ESLint, etc) right into your project so you have full control over them. All of the commands except `eject` will still work, but they will point to the copied scripts so you can tweak them. At this point you're on your own.

You don't have to ever use `eject`. The curated feature set is suitable for small and middle deployments, and you shouldn't feel obligated to use this feature. However we understand that this tool wouldn't be useful if you couldn't customize it when you are ready for it.

### `npm run server`

Starts the Node.js API server from `server.js`.

### `npm run worker`

Starts the flyer job background worker from `worker.js`.

## Firestore database

The API, worker, and Firestore maintenance scripts use the named database
`mailaverse-enterprise` in the project selected by their Firebase credentials.
The CRM import script also targets this database and requires a Python
`firebase-admin` version that supports `firestore.client(database_id=...)`.
Changing the database requires a code change; it is not controlled by an
environment variable.

Before deploying, verify that the destination has current data, the required
indexes and permissions. Coordinate the API, worker, and standalone Jetso
cutover and account for writes made since the migration snapshot. Migration
does not automatically copy indexes or database settings. Until deployment,
the existing production processes continue using their current database.

### Copy index definitions from `(default)`

Create `mailaverse-enterprise` first. From this directory, use Application
Default Credentials (for example, `gcloud auth application-default login`)
with permission to read database metadata and index configurations in both
databases, and to manage indexes in the destination when applying changes.

```bash
# Preview only.
node scripts/cloneFirestoreIndexes.js --project=flyer-genie

# Submit index changes to mailaverse-enterprise.
node scripts/cloneFirestoreIndexes.js --project=flyer-genie --apply
```

The script copies explicit composite and single-field indexes, skips matching
definitions, and leaves destination-only indexes alone. Standard indexes use
`DENSE` density in Enterprise because `SPARSE_ALL` isn't supported there;
review queries involving missing fields before cutover, since index behavior
can differ. Empty Standard single-field exemptions are skipped because
Enterprise does not support field index overrides and has no automatic field
indexes to exempt. Automatically inherited Standard indexes, documents, and
TTL policies are not copied. Firestore API errors are reported per index.

Index builds are asynchronous. Check the Firestore console or rerun the
preview to verify readiness before cutover; `submitted` does not mean `ready`.
When Node must use the environment's HTTPS proxy, add `--use-env-proxy` after
`node` to either command.

### Auth session retention

Refresh sessions are rejected immediately on expiry or revocation; cleanup is
separate. New and refreshed `authSessions` documents have a Firestore timestamp
`deleteAt` equal to their rolling `expiresAt`, capped by their absolute expiry.
Logout, password reset, device-limit and token-reuse revocations retain their
records until that expiry. Biometric sessions are separate and are not revoked
by ordinary app logout. Access JWTs remain valid until their own expiry.

Complete these steps for each project and database:

1. Deploy the updated API to **all** instances before backfilling or enabling
   TTL. Older instances can refresh a session without updating `deleteAt`,
   causing TTL to delete an otherwise active session.
2. With Application Default Credentials and access to the named database,
   preview and then apply the backfill:

   ```bash
   node scripts/backfillAuthSessionTtl.js --project=flyer-genie
   node scripts/backfillAuthSessionTtl.js --project=flyer-genie --apply
   ```

   The script re-reads each document transactionally, does not overwrite an
   existing timestamp, and reports missing, malformed, or mismatched expiry
   fields. Review and resolve any invalid records; rerun until none are
   reported. Deletion of expired records begins once the policy is active, so
   review the dry run before applying.
3. Configure and verify a Firestore TTL policy for collection group
   `authSessions`, timestamp field `deleteAt`, in `mailaverse-enterprise`.
   For example, with the appropriate Google Cloud permissions:

   ```bash
   gcloud firestore fields ttls update deleteAt --collection-group=authSessions \
     --database=mailaverse-enterprise --project=flyer-genie --enable-ttl
   gcloud firestore fields ttls list --collection-group=authSessions \
     --database=mailaverse-enterprise --project=flyer-genie
   ```

TTL configuration is not deployed by this repository or copied by the index
clone script. Firestore TTL deletion is asynchronous (typically within 24
hours of expiry), incurs delete charges, and must not replace the application's
expiry checks. See [Firestore TTL documentation](https://cloud.google.com/firestore/native/docs/ttl).

## Dashboard campaign search

The dashboard header searches the current merchant's campaign titles in
`flyers`, restricted to the active campaign tab. Search results are paginated
and do not change the dashboard summary cards. The server verifies the staff
account and obtains its company from Firestore; clients cannot choose a company.

Search uses Firestore Enterprise text matching, not arbitrary substring or
prefix matching. It searches terms in the `header` field, including campaigns
outside the initial 100. Firestore's text index language and tokenization affect
English and Chinese results; verify representative titles in both languages
before enabling the feature. Results are ordered by `createdAt` and document
ID, descending; documents without `createdAt` cannot be reliably paginated.

Before deploying, create a collection-scoped **text** index for collection ID
`flyers` in `mailaverse-enterprise`, and wait for it to be ready. Keep `header`
as the only globally matched text field: the route sends bare terms, which
Firestore matches against globally indexed fields. Adding other globally
matched fields would expand the search beyond titles.

The production index uses automatic language detection. The example below
uses the Firestore Admin REST API with the active Google Cloud CLI account.

```bash
printf 'header = "Authorization: Bearer %s"\n' "$(gcloud auth print-access-token)" |
  curl --fail-with-body --config - \
    --header 'Content-Type: application/json' \
    --data '{"queryScope":"COLLECTION","apiScope":"ANY_API","fields":[{"fieldPath":"header","searchConfig":{"textSpec":{"indexSpecs":[{"indexType":"TOKENIZED","matchType":"MATCH_GLOBALLY"}]}}}]}' \
    'https://firestore.googleapis.com/v1/projects/flyer-genie/databases/mailaverse-enterprise/collectionGroups/flyers/indexes'
```

Index creation incurs Firestore charges. Search also loads lottery data and
campaign coupon engagement; the existing engagement endpoint scans matching
company claims, so search frequency and claim history affect read costs.
The SDK upgrade to Firebase Admin 14 requires Node.js 22 or newer; this project
declares Node.js 24.

## Super-admin page search

The header searches only the current list: Flyers, Users, Companies, Credit
Requests, or Jetso Blog. The Users list searches `users` followed by
`crm_contacts`; each other page searches one collection. Results are ordered
by document ID and paginated, rather than limited to the currently loaded rows.
Summary cards are unaffected. Only authenticated super-admins may call the
search endpoint. Search uses tokenized Firestore text matching, not substring,
prefix, exact-email, or cross-collection lookup. Missing indexed fields are
not searchable; verify representative English and Chinese data after indexing.
Stored identifiers such as `bank_transfer` must be entered as indexed;
`bank transfer` is not equivalent.

Before deploying, ensure each of these collection-scoped text indexes exists
in `mailaverse-enterprise` and is ready. Index each listed field as `TOKENIZED`
and `MATCH_GLOBALLY` in **one** index per collection, with `SPARSE_ANY` density
and automatic language detection:

| Collection | Fields |
| --- | --- |
| `flyers` | `header` (shared with merchant dashboard; do not add more fields) |
| `users` | `username`, `displayName`, `email` |
| `crm_contacts` | `name`, `email` |
| `companies` | `companyDisplayName`, `name`, `nature`, `contact` |
| `creditRequests` | `username`, `companyDisplayName`, `companyName`, `paymentMethod` |
| `jetsoPosts` | `draft.header` |

Firestore chooses one eligible text index for a query. Avoid competing text
indexes with different global fields in these collections, since they can
change which data matches. The flyer index must remain title-only to preserve
merchant search behavior. Creating indexes incurs charges and can take time;
the application reports an error while a required index is unavailable.
Company result enrichment currently reads active company wallets, as does the
existing company list, so it can add read costs.

## Mobile flyer ordering and backfill

The mobile API can order flyers by `scheduledAt` descending. For an unscheduled
flyer this field equals its `createdAt`; a scheduled flyer uses its actual
release time. Future releases are excluded before the page limit is applied.
Existing `createdAt` ordering remains available to other clients.

Before deploying the mobile change:

1. Deploy the API changes so new flyers have a sortable `scheduledAt`.
2. Create and wait for a Firestore composite index on collection `flyers`,
   collection scope: `companyId` ascending, `scheduledAt` descending.
3. With Application Default Credentials for the intended project, review the
   backfill, then explicitly apply it:

   ```bash
   node scripts/backfillFlyerScheduledAt.js --project=PROJECT_ID
   node scripts/backfillFlyerScheduledAt.js --project=PROJECT_ID --apply
   ```

   The script uses transactions, normalizes timestamps to UTC and can be
   rerun. It reports invalid dates and exits nonzero; repair those records and
   rerun before proceeding. Firestore excludes missing sort fields from queries.
4. Deploy the mobile app after the backfill and index are complete.

The mobile promotion screen currently requests the first 100 flyers; its lazy
list/grid rendering is not network-level infinite scroll.

`GET /api/flyer/:flyerId` provides public promotion details for mobile
notifications and links without an access token. Public requests return 404
for missing, future-scheduled or invalid-schedule flyers. Authenticated owners
and super-admins retain access to their scheduled flyers. Requests with an
invalid or expired access token return 401. Responses are not cacheable because
visibility depends on authentication.

## Flyer district targeting

The target district starts empty. For merchant-created leaflets, queries and QR
flyers, the API uses the company district only when the submitted target is
empty. An explicitly selected district is retained. Selecting All Districts
stores `ALL_DISTRICTS` and clears the targeted building. Event targeting uses
its submitted value and does not inherit the company district.

Release the mobile app with `ALL_DISTRICTS` support before offering this option.
Older installed versions do not recognize it and may exclude these flyers from
Nearby; releasing the new app alone does not update those installations.
Existing empty targets are not migrated or interpreted as all districts.

## Editing from list views

Click an editable row or card to open its editor. With a keyboard, Tab to the
item's link or card and press Enter. Other controls, such as Download, Delete,
status changes, and public links, still work separately.

## Merchant products

The profile area has Profile and Products tabs. **Preview on Jetso** on the
Company Profile tab opens the saved public company page in a new tab. Save any
changes before previewing them. Company previews use the origin of
`REACT_APP_JETSO_SITE_URL` when set, or `https://jetso.mailaverse.io` by default.

The Products tab opens the product list, with separate add and edit pages using
the same form for image uploads and active/inactive status. Only active products
appear in the mobile company page and Jetso catalog. Public product pages use
cursors that remain valid when the cursor product is deactivated.

Create the Firestore composite index manually for collection ID `products`,
**Collection** scope, with `active` ascending and `createdAt` descending. Wait for
the index to finish building before using public catalogs; index deployment is
not managed by this project.

Regression checks:

```bash
node --test test/merchantProducts.test.js test/companyProducts.test.js
CI=true npm run test:frontend -- --watchAll=false --runInBand test/frontend/pages/Profile/MerchantProducts.test.js
```

## Flyer coupons

Leaflet and QR flyers can contain up to five coupons. Coupon order is fixed after
publication. Merchants can edit coupon details from the Coupons page; changes
update the source flyer and reusable library entry atomically and apply to future
claims. Existing claimed coupons retain their original details. Coupon quantities
cannot be lowered below the number already claimed. The editor reports a conflict
if the coupon changed while it was open; reload before saving again. Older secondary
library entries lack a source reference and require a scan of the company's flyers
on their first edit. Missing or ambiguous source coupons cannot be edited.
The authenticated `GET /api/company/me/coupons/:couponId` and
`PATCH /api/company/me/coupons/:couponId` endpoints read and update company-owned
coupons. PATCH accepts a `coupon` object containing editable fields and an optional
`expectedUpdatedAt` revision.
The mobile app lets users select and claim one
eligible coupon at a time; users may separately claim other eligible coupons.
The API checks each selected coupon for previous claims, expiry and availability.
Expiry dates are inclusive through the specified UTC calendar date. Each saved
coupon is redeemed separately. Older mobile apps may claim all eligible coupons
or display and claim only the first coupon; the first claim keeps the original
flyer-based ID.

### Campaign dashboard rates

- Grabbed rate is reward claims divided by the campaign's maximum reward
  claims. Estimated reach is not the denominator.
- Coupon inventory downloaded is the sum of coupon claims divided by the sum of
  allocated coupon quantities. If any coupon is unlimited, or the campaign
  has no coupons, the rate is unavailable.
- User-reported coupon use is the number of distinct users who marked at least
  one campaign coupon as used divided by the number of distinct campaign
  coupon downloaders. It is not a merchant-verified redemption rate. Claims
  are grouped from `users/*/coupons` using their recorded `companyId` and
  `claimedAt`; records missing either field are not included. The endpoint
  uses the same Firestore collection-group query and index as company claims.
  It reads all matching company claims, so read costs grow with claim history.
  The overall user count deduplicates across the displayed campaigns.

The selected-claim endpoint is `POST /api/coupon/claim-selected` with
`flyerId` and `couponId`. It returns one entry in either `data.claimed` or
`data.skipped`, including the current download count; a skipped entry includes
its reason. Legacy single-coupon flyers use `primary` as the coupon ID.

Deploy the API and public site before the mobile app and merchant portal. For a
staged rollout, build the portal with `REACT_APP_ENABLE_MULTI_COUPONS=false`
to hide multi-coupon authoring until the clients are ready, then rebuild with
the flag unset or `true`. Existing flyers and coupon claims remain compatible.
Coupon download totals count coupons, not unique users.

Focused server checks:

```bash
node --test test/flyerCoupons.test.js test/couponBulkClaim.test.js
```

## Imported platform vouchers

Super admins import code and QR image pairs using a UTF-8 CSV with the header
`code,image_filename`, followed by one pair per row. Select all referenced
images; filenames must match exactly, including case, and must be unique.
Review the paired preview: the system does not verify QR image contents against
codes. Each pair is one voucher. CSV row order determines assignment order;
later batches follow earlier ones. Duplicate codes in a voucher are rejected.
Each import is limited to 100 pairs with PNG, JPEG, GIF, or WebP images, each
at most 5 MiB and 20 MiB combined. Codes retain leading zeros and spaces.

Set `VOUCHER_IMAGE_ENCRYPTION_KEY` on every API instance to the same base64
encoding of a securely generated 32-byte key before importing images. Store it
in a secrets manager, back it up securely, and do not rotate or remove it without
first migrating all encrypted images; existing vouchers become unreadable if it
is lost or changed. For example, generate a key locally with
`openssl rand -base64 32` and configure the result as a secret, not in source
control. Image imports fail explicitly if the key is not configured.

Images are encrypted in Cloud Storage and served only through an authenticated,
redemption-owner-checked API. Redeemed vouchers keep the shared artwork in
`voucherImage` and expose the authenticated QR image path in `importedQrImageUrl`.
Ensure
Firestore security rules deny direct client
access to `vouchers/{id}/inventory`, `vouchers/{id}/importedCodeIndex`,
`vouchers/{id}/imports`, and other users' `voucherRedemptions`; the API uses the
Admin SDK. Verify deployed rules separately before enabling this feature.
Imported voucher deletion is a soft delete so previously redeemed images remain
available. If an upload or transaction fails unexpectedly, the server logs the
encrypted object paths for cleanup review. Before deleting such an object,
confirm it is not referenced by voucher inventory or a redemption; a transaction
may have committed despite a lost response.

Deploy the API and updated mobile client before enabling imported vouchers:
older mobile clients cannot display an imported image. Focused server checks:

```bash
node --test test/importedVouchers.test.js
```

## Super Admin Registration

Super admin accounts should not be created through the public company onboarding form or the staff registration API.

Use the setup script instead.

Requirements:

- `GOOGLE_APPLICATION_CREDENTIALS` points to a service account JSON file with Firestore access
- dependencies are installed with `npm install`

Run:

```bash
npm run create:super-admin -- \
  --username platform-root \
  --displayName "Platform Root" \
  --password "change-this-password" \
  --locale en
```

The script creates a `staffs` document with:

- `role: "super-admin"`
- `companyId: null`
- `profile.locale` from `--locale` or `en`

You can also provide values through environment variables:

```bash
SUPER_ADMIN_USERNAME=platform-root \
SUPER_ADMIN_DISPLAY_NAME="Platform Root" \
SUPER_ADMIN_PASSWORD="change-this-password" \
SUPER_ADMIN_LOCALE=en \
npm run create:super-admin
```

## Jetso marketing blog

Super admins can manage articles at `/jetso-blog` in the portal. Articles use
the separate Firestore `jetsoPosts` collection and never create flyers, reward
budgets or distribution jobs. They appear only in Jetso's bilingual `/blog`
section. Tiptap 3 is self-hosted and MIT-licensed; no paid editor/cloud service
is required. CRM editing is unchanged.

The WYSIWYG description supports headings, links, lists, text alignment,
image uploads, drag resizing, percentage widths, image alignment, alt text and
captions. Tables and two-column layouts are not included. Optional authored
English/Traditional Chinese translations retain the original content fallback.

Save draft does not modify a live article. Preview renders the current unsaved
draft without writing it. Publish/Update published atomically replaces the public
snapshot, with optimistic revision checking. Initial publication can be scheduled;
scheduled replacements of live articles are rejected. Unpublish and archive remove
the public snapshot. Public blog HTML and blog sitemaps use `no-store` so later
requests see publication changes immediately; this cannot erase pages already
downloaded or search-engine caches.

Uploads require super-admin authentication and accept static JPEG/PNG/WebP up
to 5 MiB and 8192 pixels per dimension (40 million input pixels maximum). Images
are decoded, orientation-corrected, stripped of metadata and converted to WebP
in the existing Cloud Storage bucket under `jetso-blog/`. SVGs, animated files
and invalid image bytes are rejected. Uploaded marketing images are public,
including images in unpublished drafts; do not upload confidential material.
There are at most 20 inline images across the original and translations,
and 500 KiB of submitted content. Large draft/public combinations are also
rejected before exceeding Firestore's 1 MiB document limit.

The server validates versioned Tiptap JSON, derives and sanitizes its HTML, and
stores image references in both draft and public snapshot. Upload metadata is
tracked separately in `jetsoPostImages`. To report uploads older than seven days
that are not referenced by either copy, run
`node scripts/reportJetsoBlogImages.js` with application default credentials.
This is read-only: review current references again immediately before any manual
cleanup, since an editor may have saved during the report. Unexpected upload
failures log the specific object path for review; do not delete it until its
registry and article references have been checked.

Deployment prerequisites:

1. Deploy the backend and Jetso readers before enabling the new portal build.
   Run `npm ci` on the declared Node.js 24 runtime; Sharp's platform-specific
   optional packages must be installed for the image decoder.
2. Preserve Firestore single-field descending indexes for `jetsoPosts.createdAt`
   (portal) and `jetsoPosts.publicSnapshot.publishedAt` (Jetso). No composite
   index is required by the current post queries. Exempt `draft` and the rich
   body HTML/text/translation fields in `publicSnapshot` from unnecessary
   automatic indexing to reduce index fan-out; do not exempt the entire
   `publicSnapshot` map without restoring its `publishedAt` index. Index
   configuration is managed separately, not by this project's Firebase
   Functions configuration.
3. Verify Firestore rules deny all direct client reads/writes to `jetsoPosts`
   and `jetsoPostImages`, including drafts. Admin SDK access bypasses those
   rules: use the authenticated API for authoring and a read-only service
   account for Jetso. Grant the portal service account existing bucket upload
   and object-publication permissions. No new application secret is required.
4. `REACT_APP_JETSO_SITE_URL` may override the default
   `https://jetso.mailaverse.io` for public article links; it is a build-time value.
5. Verify publish, draft isolation, both language URLs, scheduling, unpublish,
   and the Jetso blog sitemaps. No mobile release or existing-data migration is
   needed.

Focused checks:

```bash
node --test test/jetsoPosts.test.js
CI=true npm run test:frontend -- --watchAll=false --runInBand JetsoBlog
npm run build
```

## Heroku background jobs

Flyer jobs are queued in Firestore and should be processed by a dedicated Heroku worker dyno.

### Why not `setImmediate()` in production

`setImmediate()` only defers work within the same Node.js process. On Heroku, web dynos are ephemeral and may restart before background work finishes, so in-process jobs are not reliable for production workloads.

Current behavior:

- production: the web dyno only enqueues flyer jobs
- local or non-production: inline processing is still allowed
- forced inline mode: set `NOTIFICATION_JOB_INLINE_PROCESSING=true`

### Procfile processes

This app now defines:

- `web: node server.js`
- `worker: node worker.js`

### Recommended Heroku setup

1. Deploy the app normally.
2. Scale the worker dyno to at least 1.
3. Keep the web dyno focused on HTTP traffic only.

Example:

- `heroku ps:scale web=1 worker=1`

### Optional worker environment variables

- `NOTIFICATION_WORKER_INTERVAL_MS` - polling interval in milliseconds, default `10000`
- `NOTIFICATION_WORKER_MAX_JOBS` - max queued jobs processed per cycle, default `3`
- `NOTIFICATION_WORKER_CLEANUP_BATCH` - max expired jobs deleted per cycle, default `200`
- `NOTIFICATION_WORKER_CLEANUP_INTERVAL_MS` - how often cleanup runs, default `300000`
- `FLYER_JOB_LEASE_MS` - stale processing lease timeout before a job can be reclaimed, default `600000`
- `FLYER_JOB_REWARD_CONCURRENCY` - max concurrent idempotent reward transactions per worker chunk, default `20`
- `NOTIFICATION_JOB_INLINE_PROCESSING` - set to `true` only if you explicitly want inline execution

### Notes

- The worker handles queued and failed jobs through Firestore-backed retry state.
- Expired flyer job records are cleaned up automatically by the worker.
- If you do not want a long-running worker dyno, Heroku Scheduler can call a protected worker endpoint instead, but a dedicated worker dyno is the more reliable pattern.

## Learn More

You can learn more in the [Create React App documentation](https://facebook.github.io/create-react-app/docs/getting-started).

To learn React, check out the [React documentation](https://reactjs.org/).

### Code Splitting

This section has moved here: [https://facebook.github.io/create-react-app/docs/code-splitting](https://facebook.github.io/create-react-app/docs/code-splitting)

### Analyzing the Bundle Size

This section has moved here: [https://facebook.github.io/create-react-app/docs/analyzing-the-bundle-size](https://facebook.github.io/create-react-app/docs/analyzing-the-bundle-size)

### Making a Progressive Web App

This section has moved here: [https://facebook.github.io/create-react-app/docs/making-a-progressive-web-app](https://facebook.github.io/create-react-app/docs/making-a-progressive-web-app)

### Advanced Configuration

This section has moved here: [https://facebook.github.io/create-react-app/docs/advanced-configuration](https://facebook.github.io/create-react-app/docs/advanced-configuration)

### Deployment

This section has moved here: [https://facebook.github.io/create-react-app/docs/deployment](https://facebook.github.io/create-react-app/docs/deployment)

### `npm run build` fails to minify

This section has moved here: [https://facebook.github.io/create-react-app/docs/troubleshooting#npm-run-build-fails-to-minify](https://facebook.github.io/create-react-app/docs/troubleshooting#npm-run-build-fails-to-minify)
