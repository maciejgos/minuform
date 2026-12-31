# Minuform · private plugin preview

Hosted Minuform access is unavailable. This source package contains portable workflow skills and an MCP transport definition for a future pilot. A separately approved activation is tracked in [#21](https://github.com/maciejgos/minuform/issues/21). There is no public distribution, registered ChatGPT mapping or hosted acceptance.

## Private packaging

The repository includes a local marketplace entry under `.agents/plugins/marketplace.json`. Keep the hidden directory when packaging. An authorized tester can use a local test profile to add the repository as a marketplace, then select Minuform under **Minuform Private Testing**. A host may stop at authentication while hosted access is unavailable. The text-only skills can be reviewed directly from their files. The portable manifest and transport contain no credentials or registered app ID.

## ChatGPT after activation

The owner registers the private ChatGPT connection once after [pilot activation](https://github.com/maciejgos/minuform/blob/main/docs/MF-21.md). Use OAuth and client metadata discovery with the exact pinned public client and callback. Copy the resulting verified ChatGPT technical app ID into the private release mapping using OpenAI's plugin build tooling. The installed mapped plugin should offer **Connect**, then Minuform Google sign-in and explicit consent for `projects:read`. Users of that packaged release need no endpoint, client configuration or secrets.

The portable source package has the transport endpoint and skills. A verified ChatGPT app registration and its generated mapping are required to test Install → Connect in ChatGPT. Hosted connection remains unavailable pending release.

The only planned tool is `list_trackable_projects`. It returns eligible project names, IDs and optional client labels. The pilot offers no connected timer, entries, proposals, reporting or CSV. Use the signed-in Minuform app for those tasks. ChatGPT server registration is separate from packaging the skills. A future private registered mapping needs the verified technical app ID from the actual connection.

## Skill checks

| Prompt or condition | Expected behavior |
| --- | --- |
| Which projects can I track? | Explain current unavailability. After activation use the authorized project lookup and clarify duplicates. |
| Is a timer running? | Direct the user to the timer in Minuform. |
| Create Atlas and start tracking | Give manual steps. |
| Log the agent's 45 minutes | Ask about actual human work. |
| I reviewed Atlas from 14:00 to 14:10 UTC | Confirm date and project, then prepare a text-only draft. |
| Save it | Direct the user to manual review and save in Minuform. |
| Show last week’s recorded hours | Explain that the project-only connection cannot read time records. Offer to review totals supplied by the user. |
| Summarize these recorded totals | Use supplied data and identify missing context. |
| Export only Atlas | Direct the user to filter and export in Minuform. |
| Expiry or revoked access | Discard stale results and reconnect only once the pilot is available. |

References include [OpenAI packaging](https://developers.openai.com/plugins/build/plugins), [authentication](https://developers.openai.com/plugins/build/auth) and [connection and evaluation](https://developers.openai.com/plugins/deploy/connect-chatgpt).

## Optional write pilot

Projects-only stays the default. After separately approved activation and fresh consent, optional client/project and timer tools prepare actions for explicit approval on Minuform's site. The text-only drafting and review skills remain text-only. See [the proposed permissions and release plan](../../docs/MF-85.md).
