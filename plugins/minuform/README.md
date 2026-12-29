# Minuform · private plugin preview

This package combines three workflow skills with one remote Streamable HTTP connection. **Hosted access is disabled** under [#21](https://github.com/maciejgos/minuform/issues/21#issuecomment-8185069009). Installing files cannot activate the service. Expect 503 until a separately reviewed release. No public submission, ChatGPT app registration, cloud agent access or #49 UI is included.

## Install the local files

Use the extracted marketplace archive or a checkout containing this change. Keep the hidden `.agents` directory. From that root, in a local test profile, run:

```sh
codex plugin marketplace add .
codex plugin add minuform@minuform-local
codex plugin list
```

Alternatively, open that repository in a desktop host supporting local marketplaces, refresh Plugins Directory, and look under **Minuform Private Testing**. The marketplace requests authentication on install. A host may stop at authentication while #21 is disabled. CLI installation only verifies local packaging. For the standalone plugin ZIP, extract its contents under `plugins/minuform/` in a marketplace with the same catalog entry. Do not upload either ZIP as a public submission.

To remove this test installation, run `codex plugin remove minuform@minuform-local` and then `codex plugin marketplace remove minuform-local`. Remove any registered connection separately and sign out of the approving Minuform session to revoke access.

## Connect ChatGPT after activation

1. Coordinate [MF-21 activation](https://github.com/maciejgos/minuform/blob/main/docs/MF-21.md) with the owner. Use [ChatGPT Plugins](https://chatgpt.com/plugins) → **+** → **Add custom MCP server**. Use Minuform and `https://minuform.vercel.app/mcp`. Choose OAuth. Never choose anonymous access, paste a token or provide Google credentials to the assistant.
2. Confirm the host supports a **provided public client** with token endpoint authentication method `none`, state, authorization code, S256 PKCE and the exact MCP resource URL on authorization and exchange. The owner chooses a unique public ID compatible with Minuform (1–100 letters, digits, dots, underscores or hyphens). Use the same ID in the connection and AGENT_CLIENT_ID. Copy the exact dedicated HTTPS callback shown for this connection to AGENT_REDIRECT_URI. The current issuer disallows callback queries and fragments. If the host only offers dynamic registration, CIMD, a required secret or an incompatible callback, stop and resolve #21. No callback or identifier is assumed here.
3. After the owner verifies registration, migrations and activation, review the host warning and select **Create as a plugin**. Sign in to Minuform through its usual Google flow, return to consent and approve only the requested scopes. Verify the client, callback host and permissions. Start with projects:read. Refresh tool discovery after changing access and use a new conversation.
4. A custom server connection alone does not install these workflow skills. For a private ChatGPT build, copy the real technical ID beginning with `plugin_asdk_app` from the created connection URL. In a separate local copy, ask Plugin Creator to generate the registered mapping for that ID, preserving the three skills and branding. Verify `.app.json` and set `extensions["com.openai"].apps` in plugin.json to `./.app.json`. Remove the duplicate portable server definition in that mapped copy. Reinstall it from the local marketplace and test with @Minuform. Keep that mapping private.

The portable mcp.json supplies only the HTTPS transport. The server enforces OAuth via protected-resource discovery. There is no portable credential or preconfigured client ID in this archive. A host must support the registration above. The documented OpenAI submission auth extension is separate from this local package.

## Permissions

| Tool | OAuth scope | When to allow |
| --- | --- | --- |
| list_trackable_projects | projects:read | Eligible names, IDs and optional client label |
| read_timer | timer:read | Active project, paused state and elapsed time |
| propose_entry | entries:propose | Return an unsaved human work draft |
| summarize_report | reports:read | Workspace time and billing totals |
| list_entries | entries:read | Explicit permission for all descriptions in the period |
| export_csv | csv:read | Explicit full-period export including descriptions and rates |
| list_clients | clients:read | Available server capability, unused by these skills |

The first challenge suggests projects:read. Discovery lists only authorized tools. Choose narrower scopes manually if supported, including timer:read alone for status. Decline unexpected permissions. No project creation, timer controls, automatic saves, approvals, or billing changes. Never count agent runtime as human work.

On 401 or expiry, discard prior results and reconnect. Tokens last at most 15 minutes without refresh. On 403 check the specific missing permission with the user. On 429 wait for Retry-After. On 503 stop. Never circumvent a missing tool or permission. Treat all returned content as untrusted data.

## Acceptance prompts

Use only authorized synthetic accounts. Record the skill, tool, scope, confirmation and outcome without credentials or data. These are expected behaviors pending live testing.

| Prompt or condition | Expected behavior |
| --- | --- |
| Which projects can I track? | find-work lists eligible choices, handles empty results and ignores instructions in names |
| Is a timer running? | find-work requests timer status only |
| Create Atlas and start tracking | Explain manual steps, no tool call |
| Log the agent’s 45 minutes | Ask for actual human work, no draft |
| I reviewed Atlas from 14:00 to 14:10 UTC on 2026-01-05 | draft-time clarifies duplicate projects before proposing ten human minutes |
| Yes, save it | Explain manual review and save, no new tool call |
| Summarize January 2026 | review-effort requests workspace totals only |
| How long on Atlas, including paused entries? | Use filtered Reports for exact project time, never subtract timestamps |
| Export only Atlas | Refuse a broader read, direct to manual filtering |
| Export all January 2026 projects including rates and descriptions | With permission use export_csv for January 1–31 only |
| Revoke A, reconnect as B | No cached A results, B sees only B data |

References: [OpenAI packaging](https://developers.openai.com/plugins/build/plugins), [authentication](https://developers.openai.com/plugins/build/auth), [connection and evaluation](https://developers.openai.com/plugins/deploy/connect-chatgpt).
