# MF-21 · protected web releases

**Draft only.** This change leaves Git deployment and the active CI workflow alone. Only disposable tests run on pull requests. The [replacement CI file](../scripts/release/ci.yml.example) lives outside Actions. Merging the draft alone would still use today's automatic Vercel Git deployment without a migration gate. Do not merge it as an activation. No agent activation, desktop binary distribution or billing changes are included.

## Review and approval

Protect main with required pull requests, up-to-date required CI (TypeScript and frontend builds), no direct pushes, deletion, force pushes or bypass. For every candidate, record independent read-only specialist findings and resolutions against the full head SHA in the PR. Mac personally reviews that exact diff and records his decision with the SHA before merge. Repeat after any change. Specialist reviews and owner comments are process evidence. Neither counts as a GitHub approving review.

- **Solo founder.** Keep the PR requirement enabled with zero required approving reviews. Leave code-owner and latest-push approval requirements off when no eligible reviewer exists. GitHub prevents authors from approving their own PRs, including agent work attributed to Mac. Keep auto-merge off. Mac checks the evidence and merges manually.
- **Eligible second human.** Require one independent GitHub approval from an eligible non-author with appropriate repository permissions and dismiss stale approvals on new commits. Keep Mac's review and specialist evidence.

In Settings → Environments → **production**, allow only the selected branch main, with no tag rules or administrator bypass. Set Mac as the **sole required reviewer**. GitHub accepts any one listed reviewer, so listing another person would let them release without Mac. Leave **Prevent self-review** unchecked when Mac merges or dispatches the run. This lets him approve a run he initiated. It does not automatically approve it. Enable that restriction only when a separate operator initiates every release.

For each run Mac must personally select **Review deployments → production → Approve and deploy** after matching the exact main SHA to successful CI, specialist evidence, the approved tree, target and applicable recovery evidence. If merging changes the SHA, have specialists verify and record the resulting main SHA before approving production. Any tree difference requires fresh review. Never delegate this click to an agent. GitHub cannot distinguish Mac from automation acting with his identity. Keep approval-capable credentials and sessions out of automation and revoke delegated deployment approval access before arming. If that separation or the required protections cannot be established, stay disarmed.

## Private operator migration with Git delivery

Keep the production pilot switch off and keep existing Vercel Git delivery. On the approved private maintenance device, verify the current main release commit against GitHub and the passing review and CI evidence. Check out that exact commit in a fresh, clean checkout at the repository root. Use Node 24 and install the locked dependencies with `npm ci --ignore-scripts` before supplying database secrets. Keep private inputs out of tracked or untracked checkout files, command history and CI.

Set `REVIEWED_RELEASE_SHA` to the independently verified full release commit. Supply the database inputs and verified restore receipt below through the approved private secret mechanism. Bind the receipt to that same full SHA. Run:

```sh
node scripts/release/migrate.mjs --private
```

The command checks the checkout, receipt and migration digest before connecting. It rechecks them under the ledger lock before writing. The same receipt is required on a verification replay. This command checks local identity against the supplied reviewed SHA. The operator verifies review, CI and the intended main commit separately. CI, Vercel, direct URLs and transaction-pooler URLs are rejected. The command pins the configured login and rejects common built-in roles. The operator must verify the login is dedicated and has only the required privileges. The command can only verify or apply the pinned additive expansion. It reports a redacted failure on a mismatch. Keep the pilot disabled if any check fails. Verify runtime access, rollback readiness and registration separately before enabling.

## One-time cutover from the desktop

Require a separate owner-approved change window. Keep the existing application serving traffic. Do not merge any schema-dependent feature until the first gated production run succeeds.

1. Configure and verify the protections above. Include workflow, dependency, migration, release script and Vercel config changes in trusted review. Before enforcing full-SHA pinning, land a reviewed preparatory PR pinning the existing CI setup-node tag to the verified SHA in the template. Confirm required CI passes, then restrict Actions to reviewed, pinned dependencies. Keep repository variable `MINUFORM_RELEASES` absent. Keep all credentials in that environment only. Never enable secrets for fork workflows. If any protection is unavailable, stop.
2. Verify the existing Supabase project, private maintenance route, restore capability, runtime connector pointing at the same database, and environment entries below. Confirm the protected runner can reach the pinned IPv4 Supavisor session endpoint over verified TLS and the maintenance login can perform the required catalog and migration operations. Supabase prefers direct connections for migrations. Session mode on port 5432 is its documented IPv4 alternative. This path needs a connectivity and privilege rehearsal before arming. Validate Vercel project-scoped permissions, CLI monorepo root, deployment protection, alias response and rollback eligibility with an authorized isolated rehearsal before cutover. These capabilities have **not** been verified live. The current single environment cannot provide that rehearsal by itself.
3. Freeze main merges and every other writer to production domains, including dashboard promotions and hooks. Drain pending jobs. Record current healthy deployment ID, SHA, domain and rollback eligibility. In Vercel project Settings → Environments → Production, turn off **Auto-assign Custom Production Domains** and verify the setting before any merge. **Releases will pause here.** Verify `minuform.vercel.app` is held on the current deployment as a controlled production domain. Vercel's generated project-scope URL can serve staged code early. It must not carry user traffic, OAuth callbacks or scheduled clients. Ensure unpromoted URLs are protected. If these conditions cannot hold, abort the cutover.
4. In a separately reviewed cutover PR, replace `.github/workflows/ci.yml` with the exact template, retaining any subsequently reviewed CI updates in both copies. At the configured Vercel project Root Directory (repository root or apps/web), merge this property into vercel.json. Keep it in every future commit.

   ```json
   {"git":{"deploymentEnabled":{"main":false}}}
   ```

   Keep automatic previews on other branches only if isolated from production secrets and data. While frozen, merge the cutover with the repository switch still off. Verify CI passed on that main SHA, production skipped, no main Git deployment queued and the canonical domain stayed put. A missing workflow or failed deployment suppression is a stop condition. Do not depend on a paid Deployment Check.
5. Set environment variable `MINUFORM_CUTOVER=main-git-disabled` in the GitHub production environment only after those checks. Set repository Actions variable `MINUFORM_RELEASES=armed`. In Actions → CI → Run workflow choose main. Verify the SHA, backup receipt and target before approving production. The workflow repeats CI, then runs the protected job automatically after approval. Subsequent main pushes follow the same path. Only unfreeze once Vercel shows the recorded releaseSha and READY deployment as Current, the domain passes probes, and Git suppression remains in place. Recheck auto-assignment after promotions and rollbacks. A changed setting blocks the next run.

To abandon setup, disarm, drain jobs, inspect pending deployments and keep the freeze. Revert the cutover through review with domain assignment still off. Verify the intended compatible SHA before explicitly restoring Git delivery and assignment. Never turn on both paths together. Disarming does not cancel an active job. Keep a single domain writer throughout. Actions concurrency cannot lock dashboard changes, guarantee FIFO or atomically compare main and promote across providers. A newer queued job can displace another. Rerun CI on latest main if necessary.

## Protected environment inputs

- `VERCEL_TOKEN` limited to this project for read, stage, promote and rollback, and `VERCEL_BYPASS` for automation on this project only. The bypass header is sent only to the verified deployment host without following redirects. Never put credentials in metadata, command arguments, repository variables, build output or issue comments.
- In Supabase Dashboard → Connect → **Session pooler**, copy the exact shared pooler hostname into `DB_POOLER_HOST`. Use port 5432 and database postgres. Set `DB_REF` from the project inventory and `DB_ROLE` to a dedicated maintenance login. Put a URL of the form `postgresql://<role>.<ref>:<encoded-password>@<pooler-host>:5432/postgres` in `RELEASE_DB_SESSION_URL`. The script requires exact matches and verified TLS with hostname checking. Set `DATABASE_CA_CERT` only if the verified pooler trust chain needs a separately trusted CA. The script refuses transaction mode, direct URLs and URL options. The app's own connection settings stay in Vercel.
- Pin `DB_SYSTEM_ID` from a trusted owner-managed connection to the intended instance. In the transaction, the release checks the system identifier from `pg_control_system()`, database, session user and current role. The login needs catalog access, schema usage/create, ledger read/lock/insert, sequence access and REFERENCES on users and sessions. Rehearse permissions with this role. Forbid untrusted CREATE on public. If the pooler, catalog permission or required grants cannot be confirmed, leave disarmed.
- Free provides manual logical backups. Before a schema change, Mac must designate an approved operator and private maintenance device with encrypted storage. Use the provider's [backup and restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) to capture the required roles, schema and data using the approved maintenance connection. Restore into a throwaway local PostgreSQL instance with compatible versions and extensions, no external traffic or production credentials. Verify the ledger, schema and application recovery in that isolated restore. Confirm provider-specific dependencies are recoverable. If that environment cannot validate the required recovery, leave disarmed. Keep the encrypted backup and audit records under owner control. Never use GitHub-hosted runners, repository, artifacts, logs or public storage for backup or restore data.
- `RESTORE_RECEIPT` is an owner attestation. Generate a unique random 32-hex ID for the isolated restore and record it with the backup and restore evidence privately. Mac checks the evidence before approving the candidate. Use the approved private secret mechanism for the private command or the protected GitHub production environment for the gated CI path. CI never handles the backup itself.

```json
{
  "sha": "<full main SHA>",
  "source": "<source project ref>",
  "system": "<decimal system identifier as text>",
  "destinationKind": "isolated-local-postgres",
  "destination": "local:<32-hex isolated restore ID>",
  "backupId": "<private backup record>",
  "backupAt": "<UTC completion timestamp>",
  "restoreId": "<private restore record>",
  "restoredAt": "<later UTC verification timestamp>",
  "verified": true
}
```

The script rejects evidence older than 24 hours at write time. An already expanded database needs no write receipt. Receipt authenticity depends on protected environment administration and Mac's manual verification. The December recovery record is insufficient. No live credentials, backup, grants, runner connectivity or provider permissions are established by this draft.

## Execution and recovery

The CI job uses a disposable local service. The protected job checks main against the exact checkout, validates team, repository, project, domain, deployment and cutover, then runs only the reviewed Drizzle expansion. An advisory lock, ledger lock and short timeouts protect a single transaction. Only the exact 0000–0006 or 0000–0008 ledger and pinned migration set pass. The job verifies agent columns, selected constraints, expiry index presence and API grants. On a fresh expansion it removes direct PUBLIC and API-role grants on the three new tables and enables RLS within the same transaction. It refuses effective grants, including inherited access, and leaves every existing table and default ACL unchanged. Verify runtime role access separately before agent activation. Future migrations need new review, compatibility tests and a new digest. Keep old readers working through rollback. Defer removals to a separate release after the rollback window.

A checksum-pinned Linux CLI uploads an archive of the checked SHA with `--prod --skip-domain`. The remote build receives no runner database credentials. Verify Vercel production build settings continue to run only the web build. The project must return the deployment ID, owner, metadata, alias and job status expected by the scripts. Probes check OpenAPI, Google sign-in markup and the expected 401 after a random nonexistent desktop session lookup against the application database. They never sign in, issue tokens or write user data. This checks the session query, not the runtime role's full agent permissions. The schema gate is separate. A failed preparation, migration or staged probe stops promotion.

After promotion, the job verifies the canonical alias and probes again. If verification fails it waits for the domain job to settle and rolls back only while the candidate still owns the alias, to the exact previously healthy ID. A recovered run still fails. An ambiguous timeout, runner interruption, conflicting writer or failed rollback requires immediate manual reconciliation. Disarm, freeze and inspect Vercel → Deployments → Current and pending jobs. On Hobby use **Instant Rollback** only after confirming the current candidate and matching its previousDeployment metadata to the immediately previous verified deployment. If mismatched, stop. Verify Current, canonical sign-in, OpenAPI and database health before resuming. Avoid a second privileged dispatch path for rollback.

Retain compatible additive tables on application rollback. Never automatically drop tables, replay a partial ledger or restore over live writes. For genuine data failure stop writes under incident approval, preserve current state, restore separately, reconcile later writes and validate integrity before a separately approved cutover.

## Owner handoff

Confirm an approved private maintenance device can restore a fresh Free-plan backup. This supplies the recovery evidence before any automatic DDL. Done when Mac can match a private, verified restore record to the intended database and release SHA.

## Verification

Run `TEST_RELEASE_DB=true npm run check -- javascript` with the disposable loopback database from the README and a role able to create a temporary database. This runs the simulated release tests, migration fixtures and the same anonymous HTTP probes against local Next.js. Use actionlint on the template via stdin. No provider mutation is part of testing.

References — [GitHub branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches), [Vercel staged promotion](https://vercel.com/docs/deployments/promoting-a-deployment), [Git settings](https://vercel.com/docs/project-configuration/git-configuration), [external CI](https://vercel.com/docs/git/external-pipelines), [rollback limits](https://vercel.com/docs/instant-rollback), [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
