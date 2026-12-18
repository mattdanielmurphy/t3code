# Slub iOS and relay setup

This prepares Slub Code for your own Apple/Clerk/Cloudflare accounts. Nothing is
deployed by a build or prebuild. Run the commands below from the repository root.
Do not use the upstream relay deployment/release workflows for Slub.

All configuration lives in **apps/slub/relay/.env** (gitignored). Start by copying
relay/.env.example there if it does not exist. Edit it locally; never print it or
commit it. Inspect key presence without values:

```sh
aios-env status --env-path apps/slub/relay/.env
```

Keep Apple .p8 files outside the checkout and never include them in build evidence.
Only public Clerk IDs and the relay origin are embedded in clients. Secret keys,
APNs credentials, database credentials and Cloudflare credentials stay in the relay.

## 1. Accounts and consoles

### Cloudflare

Use an account with slub.cc active as a DNS zone. Set **CLOUDFLARE_ACCOUNT_ID**.
Create **CLOUDFLARE_API_TOKEN**, scoped to this account and the slub.cc zone:

- Account: Workers Scripts Edit, Workers Queues Edit, Hyperdrive Edit,
  Cloudflare Tunnel Edit, Secrets Store Edit (Alchemy state backend),
  Account Settings Read, Workers Tail Read if requested by Alchemy.
- Zone: Zone Read and DNS Edit for slub.cc, Workers Routes Edit for the custom domain.
- Alchemy creates scoped runtime tokens for DNS and managed tunnels. Its identity
  must also be able to create API tokens: user API Tokens Read/Edit, or the
  equivalent account-owned token-management permission available in your console.
  Restrict newly minted tokens to this account/zone; do not give the Worker your
  deployment token. If your token cannot mint tokens, resolve that before deploy.

Alchemy's Cloudflare state backend generates and stores its encryption key and
authorization token in Cloudflare Secrets Store. Preserve those entries and the
state Worker/Durable Object (`slub-relay-state`). Slub uses a distinct `SlubCodeRelay` stack,
production stage only. It adopts slub.cc; it must not create a second zone.

The API is **relay.slub.cc** (**SLUB_RELAY_URL**). Managed tunnels use upstream's
**prod-&lt;digest&gt;.slub.cc** layout in the same zone. This avoids a delegated
tunnels.slub.cc zone and the extra certificate needed for two-level hostnames.
Cloudflare Tunnel itself has no per-tunnel fee. Hyperdrive is included in Free
and Paid Workers plans (Free has daily limits). Queues and SQLite Durable Objects
are used by upstream APNs delivery/webhook holding; select a plan supporting those
features and budget their usage. This is not a promise that the relay is free.
There is no PlanetScale, Axiom, or R2 bucket. Alchemy's Cloudflare state backend
uses its own Worker, Durable Object and Secrets Store entries.

### Clerk

Create a separate Slub application. Set **SLUB_CLERK_PUBLISHABLE_KEY** and
**CLERK_SECRET_KEY** from its API keys page. Use a production instance for a shipped
app. Enable email addresses and **email verification code** for sign-up and sign-in.
Do not require passkeys, Apple sign-in, or Google sign-in. The iOS build has no
associated domains or Apple sign-in entitlement; email codes need neither.
The inherited Clerk native authentication UI remains in use.

Create JWT template **slub-relay** (**SLUB_CLERK_JWT_TEMPLATE**) with claims:

```json
{ "aud": "slub-code-relay" }
```

Set **CLERK_JWT_AUDIENCE=slub-code-relay**. The template name and audience must
match the clients and relay. Leave Clerk's normal subject/issuer claims intact.
Enable native applications and allow redirects for **slubcode://** (including the
callback paths Clerk's native SDK requests). Use the same scheme for Slub desktop
deep links; Slub desktop already accepts slubcode://. No t3.codes or clerk.t3.codes
domain is required. If hosting the web client, allow its exact Slub HTTPS origin
in Clerk's allowed origins and redirect URLs; do not add a public wildcard.

Create a **public OAuth application**, authorization code + PKCE, and set
**SLUB_CLERK_CLI_OAUTH_CLIENT_ID**. Allow **http://127.0.0.1:34338/callback**;
desktop/server CLI authentication uses that loopback redirect, not the custom
scheme. Enable scopes openid, profile, email, offline_access. Enable the device
authorization grant if you need headless server login (Clerk may require support
to enable it). Optional (deploy works without it): add **https://relay.slub.cc/v1/webhooks/clerk**, event user.deleted;
set **CLERK_WEBHOOK_SIGNING_SECRET** from that endpoint's signing secret. This
allows upstream account-deletion cleanup to revoke rows and managed tunnels.
Do not configure T3 Chat linking or Firebase/FCM.

### Apple Developer and App Store Connect

Use paid team **457ZKWNUB2**. Register explicit App ID
**ca.mattmurphy.slub.code**, display name **Slub Code**, and enable **Push
Notifications**. Leave App Groups, Associated Domains, Sign in with Apple,
widgets, share extension and Live Activities off. Local networking/camera/audio
permissions are inherited. There is one application target, no extensions.

Create an APNs authentication key with production access for this app/team.
Put its key ID in **APNS_KEY_ID** and its .p8 text in **APNS_PRIVATE_KEY** as a
quoted multiline dotenv value. The deploy script fixes APNS_TEAM_ID=457ZKWNUB2,
APNS_BUNDLE_ID=ca.mattmurphy.slub.code and APNS_ENVIRONMENT=production. These are
not extra configuration files. Device tokens from development-signed builds are
not compatible with this production-only relay.

In App Store Connect create the iOS app record **Slub Code** with that bundle ID
and your own SKU. Complete agreements, export compliance and TestFlight details.
Under Users and Access → Integrations create a **team API key** with enough app
access for upload and automatic signing (App Manager or Admin as required by your
team's signing policy). Set **SLUB_ASC_KEY_ID**, **SLUB_ASC_ISSUER_ID**, and
**SLUB_ASC_KEY_PATH** (absolute path to the downloaded .p8, outside this checkout).
Xcode's automatic signing flags use this key; if Apple denies provisioning,
grant its role access to Certificates, Identifiers & Profiles or sign into Xcode
with an authorized team member. Do not substitute the APNs key for the ASC key.
Set **SLUB_IOS_BUILD_NUMBER** to a new integer before each upload. The app version
currently inherits upstream's version; increase it for a new App Store release.

## 2. VPS database preparation (owner/admin only)

Read-only inspection on 2026-11-29 found Postgres **14/main**, online on **5432**,
listening on all interfaces with TLS enabled, using Ubuntu's **snake-oil cert**.
No VPS changes were made and pg_hba/firewall rules were not inspected. Postgres
14 is supported by Hyperdrive; it does not need a database engine upgrade for
this integration. The existing certificate is not suitable for this stack.

1. Create a DNS-only database hostname resolving to the VPS (for example
   pg.slub.cc). A normal Cloudflare proxied DNS record does not proxy Postgres.
2. Install a publicly trusted certificate, e.g. Let's Encrypt for pg.slub.cc,
   and configure Postgres ssl_cert_file/ssl_key_file. Ensure the postgres OS user
   can read the key, restrict its permissions, and arrange renewal + reload.
   The hostname must match the certificate SAN. This stack explicitly uses
   **verify-full**, not an unverified/self-signed TLS connection.
3. Create a dedicated non-superuser LOGIN role and dedicated database, e.g.
   slub_relay, owned by that role. No CREATEDB, CREATEROLE, replication, or access
   to other application databases is needed. This first version uses the same
   dedicated role for transactional migrations and runtime access; it needs
   schema CREATE for migrations and CRUD thereafter. Use SCRAM password auth.
4. In pg_hba.conf allow **hostssl** access only to that database/role from the
   deployment machine and Hyperdrive's supported egress sources; reject non-TLS
   access. Consult Cloudflare's current connectivity guidance before assuming
   its published HTTP proxy IP list is Hyperdrive's egress allowlist. Set both
   the VPS host firewall and Oracle network security rules consistently. Do not
   open all databases/roles to the Internet to get the test working.
5. Set **SLUB_RELAY_DATABASE_URL** to
   postgresql://ROLE:URL_ENCODED_PASSWORD@pg.slub.cc:5432/slub_relay. Never put this
   URL on a command line or print it. Enable backups. The Hyperdrive configuration
   disables caching and limits origin connections to 10.

If secure public reachability is unacceptable, Cloudflare supports private
Postgres through Workers VPC/Cloudflare Tunnel or Access. That is a different
Hyperdrive origin configuration with service/token provisioning, not a plain
DNS change. This stack deliberately implements the public TLS origin; do not
deploy it unchanged against localhost, a private address or an SSH hostname.
A custom private CA would also require uploading its CA and wiring the resulting
certificate ID into Hyperdrive, which this stack does not do.

Authoritative references checked for this implementation:
[Hyperdrive TLS](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/),
[Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/),
[Postgres connection](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/).

## 3. Deploy the relay, then migrate

Install repository dependencies with Bun/the repository's vp tool first. Complete
the VPS TLS/access steps. Deploy the infrastructure before connecting any clients:

```sh
bun apps/slub/scripts/relay.ts deploy
```

This stages audited upstream sources under apps/slub/tmp and deploys the Slub
stack. It does not run upstream PublishClientConfig or write the root .env.
Preserve remote Alchemy state and its Secrets Store entries. The new Worker's
database-backed routes are not ready until the following migration completes.
FCM credentials and T3 Chat linking are absent; upstream FCM queue scaffolding
remains but cannot deliver Android notifications.

Install PostgreSQL client **17+** (psql/libpq; the script uses system CA trust)
and make psql available on PATH:

```sh
bun apps/slub/scripts/relay.ts migrate
```

This applies infra/relay/migrations/postgres in order inside one transaction,
with an advisory lock, a dedicated slub_relay_migrations journal and SHA-256 drift
checks. Re-running skips applied migrations. Use only the dedicated Slub database;
it does not adopt a populated T3 database or its migration journal. It connects
directly with certificate and hostname verification. All 17 upstream SQL
migrations passed a local PGlite smoke check; the psql runner and real database
connection still need this credentialed test.

Confirm https://relay.slub.cc responds and Cloudflare shows the Hyperdrive
binding, APNs queues and Worker. Do not paste deployment state or secret-bearing
logs in chat. For future upgrades with existing clients, apply compatible schema
migrations before deploying code that requires them.

## 4. Build server, web and desktop

```sh
bun run --cwd apps/slub build
```

This embeds SLUB_RELAY_URL, SLUB_CLERK_PUBLISHABLE_KEY,
SLUB_CLERK_JWT_TEMPLATE and SLUB_CLERK_CLI_OAUTH_CLIENT_ID via upstream's public
config aliases. Missing values stop the build instead of falling back to T3.
The server authenticates its activity publisher with the same Slub identity.
Both client and server tracing defines are disabled. Package with the existing
Slub packaging flow; installation is a separate owner step. Never test this
build against ~/.slub or ~/.t3; use an isolated T3CODE_HOME as in README.md.
Changing relay/Clerk config requires rebuilding, not merely updating the env file.

## 5. Build and upload iOS locally

Install the repository-supported Xcode/SDK, CocoaPods and Bun. The current Slub
icon is derived from assets/icon.png as assets/mobile-icon.png, a square
1024×1024 PNG flattened onto white without alpha, for the iOS icon. The iOS launch
screen fills the window with `assets/launch-cloth.jpg`, the centered slub mark
woven into extended herringbone cloth. Desktop and web use the same artwork.
There is no Expo owner, EAS project ID, Expo update URL, or OTA update service.

For a credentials-free native configuration check only:

```sh
bun apps/slub/scripts/mobile.ts prebuild --fixture
```

The fixture uses a dummy Clerk identity; never archive it. Normal prebuild reads
your public configuration from the single env file. Generated iOS output stays
under apps/slub/tmp/mobile-build/apps/mobile/ios; upstream apps/mobile is untouched.
Each run replaces the previous staging tree (moves it to Trash).

```sh
bun apps/slub/scripts/mobile.ts archive
```

This prebuilds, verifies bundle/name/team/production push and forbidden domains
and extensions, installs pods, archives Release with automatic signing and the
ASC key, then exports an IPA into apps/slub/release/ios. It does **not** upload.
Local archive/signing is not proven until your certificates, team and API key
are available. It may need Apple's provisioning permission as described above.

To put the current build straight onto your paired iPhone (no export, no upload):

```sh
bun apps/slub/scripts/mobile.ts device [--udid <phone>] [--build-number <n>]
```

It finds the one available physical iPhone first (or stops with "connect and
unlock"), refuses while another SlubCode xcodebuild runs, then prebuilds fresh,
archives Release development-signed into apps/slub/tmp/device-build/ with the
bundler watchdog (6 GB, `--limit-gb`, `-jobs 4`), checks the app's build number,
code signature and that the profile lists the phone, installs with
`xcrun devicectl` and reads the build back from the phone. The build number
defaults to UTC `yyyyMMddHHmm`. Device and archive builds also use the shared
`hud-kit/selfupdate/build_name.py` generator once before prebuild. The same label
appears in Settings → About and the app's `BuildName` plist entry. Set `HUD_KIT`
if the kit lives outside the usual sibling checkout.
In a separate worktree, link `apps/slub/relay/.env` to the main checkout's
(`ln -s <main>/apps/slub/relay/.env apps/slub/relay/.env`); it is git-ignored.

```sh
bun apps/slub/scripts/mobile.ts upload
```

To archive, export and upload in one step (what Tyler's TestFlight copy needs):

```sh
bun apps/slub/scripts/mobile.ts testflight [--build-number <n>]
```

The build number defaults to UTC `yyyyMMddHHmm`, so it always rises past earlier uploads.
The desktop app menu's **Send iPhone Build to TestFlight…** runs the same thing in the
background through `apps/slub/scripts/testflight.sh` (one run at a time, log in
`~/.slub/testflight.log`, a notification when it finishes). The Internal TestFlight
group has access to all builds, so you and Tyler get each upload once Apple has processed it.

Only `upload` and `testflight` invoke xcrun altool with --apiKey/--apiIssuer. It copies
the ASC key to a mode-0600 temporary key directory and moves that copy to Trash
afterward; empty Trash according to your key-retention policy. Wait for Apple's
processing, add yourself as a TestFlight tester and install through TestFlight.

## 6. Sign in and test a real push

1. Open the newly built Slub desktop, sign into **Slub account** in Settings using the Slub Clerk
   email code, and register this environment. Confirm its tunnel is in slub.cc.
2. Install Slub Code from TestFlight. In desktop Settings → Slub account, choose
   **Sign in on iPhone** and scan the code with the iPhone app. Each code works
   once for two minutes; choose **New code** after expiry. Email-code sign-in
   with the **same Clerk account** remains available. Connect to the registered
   environment and allow notifications.
   Push registration stays enabled despite reusing the Personal Team path to
   remove extensions. The build reports a normal paid-team push capability.
3. In mobile notification settings enable notifications. Lock the phone or put
   Slub in the background. Start an agent task on desktop that finishes or asks
   for input. Confirm one APNs notification arrives and opens the intended thread.
4. Disable notifications, repeat and confirm no push; re-enable and verify again.
   Sign out and check that the device registration is revoked. No widget or Live
   Activity should appear. If delivery fails, inspect relay delivery attempts and
   APNs reason/status with private logs; check production token, bundle, team and
   key first. Test remote network access as well as local Wi-Fi.

No deployment, database migration, archive, upload, Clerk sign-in or physical
device push was performed during code preparation. Those are credentialed tests
for this runbook's later execution, not claims made by the prebuild check.
