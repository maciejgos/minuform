# MF-21 · Vercel Git release

GitHub CI runs portable tests against disposable PostgreSQL. Native Vercel Git delivery builds the reviewed main commit. The Vercel Build Command verifies the already-applied schema read-only before it starts Next.js. The projects-only pilot remains off until the approved Production settings and hosted consent are verified.

## One-time build setup

1. Verify the Minuform Vercel project uses the linked GitHub repository, protected production branch main, Node 24.2 or later within the Node 24 release line and the intended root directory. Keep ordinary Git delivery and existing install/output settings. Enable Vercel's system environment variables. If the root is apps/web, keep workspace dependencies and source files outside the root accessible.
2. In Build and Deployment settings, set the Build Command override to `npm run build:vercel --workspace @minuform/web`. Check the override and root together before the reviewed merge. Schedule the first build with the owner since the previous commit does not have this script.
3. Configure `DB_REF`, `DB_SYSTEM_ID` (decimal PostgreSQL system identifier from trusted provider evidence) and `SUPABASE_READ_TOKEN` in Production only. Use a privately supplied, project-specific Database read-only credential supported by Supabase Management API. Verify its effective scope before use. The build gate does not use the application's database login. Vercel project environment variables can also be available to server functions. Keep secrets server-side, out of public prefixes, source, build artifacts and logs. If the intended scope cannot be established, leave the rollout blocked.

## Verification and rollback

The named Build Command requires Vercel's system metadata. Deliver only reviewed main Git builds through this command. An ungated Preview build cannot be promoted to Production. Standard Preview builds skip schema access. Local builds use `npm run build`. Production requires the exact GitHub repository ID, owner and name, main branch and a full Git commit SHA supplied by Vercel. The fixed [Supabase Management API](https://supabase.com/docs/reference/api) query checks the approved project route, PostgreSQL identity, read-only role, nine ledger entries and their exact hashes/timestamps, agent table signatures, RLS, constraints, index and API grants. Missing or mismatched configuration, pending migrations and drift stop the command before Next.js. Migrations 0007 and 0008 are already applied. This build performs no DDL.

Record the previous healthy deployment and check the first Production build log for the schema no-op and successful Next.js build. Verify READY, the exact reviewed SHA and the canonical domain, then check web sign-in and MCP's disabled response. If the build stops, inspect its redacted failure and verify the canonical domain still points to the predecessor. If application validation fails after delivery, use Vercel's rollback to the verified eligible previous deployment and recheck the canonical domain. An application rollback leaves the additive database schema in place. [Vercel Build Command](https://vercel.com/docs/builds/configure-a-build) · [Vercel rollback](https://vercel.com/docs/instant-rollback)

## Future private operator migrations

A future additive migration needs a separately approved, reviewed migration set, compatible previous app, and an owner-verified fresh backup and isolated restore on approved private equipment. Use a dedicated least-privilege maintenance role. Verify strict TLS through the approved session pooler, exact project and role, database identity, ledger permissions and migration digest. Do not reuse the app's privileged credentials or create broader alternatives when access was denied.

On the approved private device, independently confirm the reviewed main commit and CI. Use a fresh clean checkout and Node 24.2 or later within the Node 24 release line. Install locked dependencies with `npm ci --ignore-scripts` before supplying private inputs. Use the approved private secret mechanism for `REVIEWED_RELEASE_SHA`, `RELEASE_DB_SESSION_URL`, `DB_ROLE`, `DB_POOLER_HOST`, `DB_REF`, `DB_SYSTEM_ID`, optional trusted `DATABASE_CA_CERT`, and `RESTORE_RECEIPT`. The session URL has format `postgresql://<role>.<ref>:<encoded-password>@<pooler-host>:5432/postgres`. Keep the inputs and backup data outside the checkout, CI and logs.

The receipt is a private owner attestation with the fields `sha`, `source`, `system`, `destinationKind` (isolated-local-postgres), `destination` (local: plus 32 hex characters), `backupId`, `backupAt`, `restoreId`, `restoredAt` and `verified` (true). The backup must be less than 24 hours old when the operator runs the command. The private command also requires the receipt on replay:

```sh
node scripts/release/migrate.mjs --private
```

It checks the checkout, receipt and pinned migrations before connection and again before DDL. It uses advisory and ledger locks, a single transaction and fail-closed schema and grant checks. Replaying an exact applied release verifies the schema without applying it again. A future migration must update and independently test the pinned set. For actual data recovery, restore separately under explicit approval, reconcile later writes, and verify integrity before cutover. There are no automatic down migrations.
