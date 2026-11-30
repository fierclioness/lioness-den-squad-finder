# Phase 3 isolated Discord test

This uses a short-lived GitHub Actions runner and its disposable PostgreSQL database. The Discord app uses the Gateway and keeps its Interactions Endpoint URL blank. The test app and test server are dedicated to this exercise.

## One-time setup

1. As FiercLioness, create a private Discord server named **Den Matchmaker Phase 3 Sandbox**. Invite only your CtrlAltDefeat account. Create one text channel named **phase3-checks** and three voice channels named **Squad Room 1**, **Squad Room 2**, and **Gaming Lounge**. Give both test accounts permission to view the text channel, use slash commands, and join the voice rooms.
2. In the Discord Developer Portal, use the separate application named **Den Matchmaker Phase 3 Test**. Configure guild installation only, keep **Public Bot** off, leave **Interactions Endpoint URL** blank, and enable **Server Members Intent**. Install it only in the dedicated sandbox using the `bot` and `applications.commands` scopes. It does not need Administrator permissions.
3. Save the new bot token as the **PHASE3_BOT_TOKEN** secret in the GitHub repository environment **phase3-live**. Restrict that environment to the `feature/request-to-squad-up-phase-3` branch. Enter the token directly in GitHub’s secret field. Keep it out of chat, screenshots, commits, and shell history. The operator saves the two verified Discord account IDs, owner first, in the `PHASE3_TEST_ACCOUNT_IDS` environment secret. The runner requires exact IDs and checks that the approved owner owns both the app and sandbox.
4. Obtain FiercLioness’s explicit approval for a new live session and coordinate the start with her availability. Both approved accounts must be back in the isolated sandbox before starting. After approval, the operator can push an empty commit to the isolated branch with the exact message `Start approved Phase 3 live test` for the focused flow or `Start approved Phase 3 single DM test` for one notification attempt. Ordinary pushes skip the live job. Run Discord commands only in the sandbox’s **#phase3-checks** channel after the operator confirms **READY**.

## Focused retest

Allow about 8–12 minutes of active testing. The runner starts only at the coordinated time and provides a 60-minute window. Wait for **READY** before using Discord commands. Use only the Phase 3 Sandbox’s **#phase3-checks** on both accounts. The runner supplies private synthetic Call of Duty and Sea of Thieves listings and starts with DM notifications off.

1. **FiercLioness:** Run **/squad requests → Settings → Enable DM notifications**. **CtrlAltDefeat:** Run **/squad list**, use **Next** to reach **Call of Duty (TEST)** if necessary, select **Request to Squad Up**, then choose **Play Now** and any preset and send. While it is pending, try **Request to Squad Up** again on Call of Duty. Expect the pending-request message immediately, with no duration form.
2. **FiercLioness:** Check whether the test bot DM arrived. Open **/squad requests → Incoming** and accept even if the DM did not arrive. Expect **🎉 YOU’VE FOUND YOUR SQUAD!** and the lobby message. Select **Keep Looking** and confirm the listing remains active and the accepted connection is preserved.
3. Open **Connect on Discord** from the accepted connection. On desktop and mobile or tablet, tap the profile shortcut and check that it opens the squadmate’s profile and causes no mention notification. The plain username is available as a fallback. On **CtrlAltDefeat**, find the accepted request under **/squad requests → Outgoing → Connection options** and select **My Squad Is Ready**. Check that the synthetic Sea of Thieves listing closes, that the accepted connection remains available, and that FiercLioness’s Call of Duty listing is still available.
4. **CtrlAltDefeat:** Send a second request to the Call of Duty listing. **FiercLioness:** Decline it in **Incoming**. **CtrlAltDefeat:** Select **Request to Squad Up** again on that listing. Expect the **24-hour cooldown** message immediately, before the form.
5. Tell the operator whether the DM and profile shortcut worked, including the devices used, any mention notification, and any differences. **FiercLioness:** Run **/phase3-finish** when finished. Keep both accounts in the sandbox. The temporary database is discarded when the job closes.

The earlier live results cover the full connection option menus, voice join and real departure. Automated checks cover withdrawal, block/unblock, pause/resume, notification opt-out, and exact retention and cooldown boundaries. The focused retest does not repeat those checks.

## Diagnostic evidence

Sandbox DM diagnostics emit the failed step, a fixed outcome, and only a bounded HTTP status and Discord numeric error code when applicable. They never emit Discord response/error text, tokens, account or channel IDs, requests, message text, or settings values. The worker rechecks eligibility before opening a DM and immediately before sending. A failed or uncertain attempt is terminal for that notice and leaves the private inbox intact. A successful Discord API receipt and a member seeing the DM are recorded separately.

The profile shortcut is enabled only for this isolated runner. It appears within an accepted connection and sends no mention notifications. The preview keeps the Discord username available even if a client does not open the mention as a profile.

## Evidence and test limits

The focused job checks the exact two-account roster, app separation, slash command scope, channel permissions, early duplicate and decline denials, celebratory acceptance, Keep Looking, independent listing closure, profile rendering, DM diagnostics and scheduled cleanup of aged synthetic records. The existing disposable PostgreSQL suite covers the full duration and quota boundaries, simultaneous operations, block and pause, DM opt-out and delivery failure, listing close, and retention. There is no 24- or 72-hour wait for the test.

The sandbox voice rooms mirror the Den’s names. Their permissions and actual voice access are verified in the sandbox. Discord may block a DM even when a member opts in. Report what actually arrived on each account so the inbox fallback and transport result can be distinguished.


## Verification record — November 29, 2026 ET

[Isolated Discord run and teardown](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46352966453/job/141630437081) · [Disposable PostgreSQL and security checks](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46352966521)

FiercLioness completed the desktop and tablet checks and ran `/phase3-finish` at 11:51 PM ET. GitHub Actions stopped and removed the PostgreSQL service container and its network after the session. The sandbox used a job-local database and produced no database export. The run recorded 42 private replies, two requests saved, one acceptance, one decline, and two rejections. The run’s overall status is failed because its required DM-delivery check recorded zero sent and two unavailable.

| Approved decision | Live and automated evidence |
| --- | --- |
| Discord identity | Sender username disclosure confirmed live. The runner verified exactly two authorized accounts by ID. Synthetic tests check authorization and what each participant can see. |
| Notifications | Private inboxes worked live on desktop and tablet. Both delivery attempts were unavailable after opting in. Automated checks cover consent defaulting to off, changes to opt-out before delivery, terminal failures, and inbox fallback. |
| Expiration | All three choices appeared live. Automated tests cover exact durations, earlier listing expiry/closure, and the 12-hour expiration cooldown. |
| Guided connection | All three options opened live, and both accounts joined Squad Room 1. Discord username is the current fallback. The bot stores and sends no gaming IDs. |
| Presets | Preset selection worked live. Automated tests verify the fixed menu, including the no-message option and approved values. |
| Spam and controls | A duplicate and a post-decline retry were rejected live. The live logs grouped denial reasons. Disposable PostgreSQL verifies the exact 24-hour decline and 12-hour expiration windows, daily quota, withdrawal, block/unblock, pause/resume and races. |
| Listing management | Keep Looking worked live. My Squad Is Ready is automated, including preservation of the accepted connection after the member’s listing closes. |
| Privacy and deletion | The live departure event triggered cleanup and a query confirmed zero related request, preference and block records. The scheduled probe removed aged synthetic records and kept a recent connection. Automated tests cover all outcome retention periods and related cleanup. The live database was discarded at session end. This isolated run did not test hosted backup retention or deletion of messages a member has already received or copied. |

### DM investigation

The worker increments one aggregate counter when a notice becomes unavailable. The saved run has no record of whether the consent recheck, membership lookup, DM channel creation/validation, Discord message send, or response validation failed. No Discord HTTP status, error code, or delivery receipt was retained. The actual cause of the missed DM could not be determined from this session. The notification code was left unchanged. Any further live diagnostic requires explicit approval. Capture only the failing stage, HTTP status and documented Discord error code, without IDs, tokens, payloads or private settings. Preserve opt-in and the private inbox.

### Branch follow-up and remaining live coverage

The branch checks request eligibility as soon as someone selects **Request to Squad Up** and repeats it at send under the request lock. Copy distinguishes the caller’s own pending request and cooldowns. A blocked, paused or otherwise inaccessible listing returns the same generic denial, and browsing does not show members’ private controls. Fresh acceptance uses **YOU’VE FOUND YOUR SQUAD!**. **Keep Looking** confirms an active listing stays active and the accepted connection is preserved. The original session’s results predate these changes. The updated code passed [core and Edge checks](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46356552937) and [disposable PostgreSQL regression and security checks](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46356552946). The [live job was skipped](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46356552942).

Discord documents user mentions and suppression of mention notifications. A private no-notification user mention after acceptance is a candidate for a tappable profile; keep the plain username fallback. Direct profile opening on desktop and mobile has not been validated, and a profile link was not added.

If a follow-up session is approved, focus on the changed early messages, fresh acceptance and Keep Looking copy, plus the outstanding DM diagnosis. My Squad Is Ready, withdrawal, block/unblock, pause/resume, notification opt-out, and exact cooldown/retention boundaries are verified in automated tests. A broader live pass on those controls requires a separate need and approval. Staging v24, the live Lioness Den, production and draft PR #2 are outside this work.


## Focused live retest verification — November 30, 2026 ET

[Isolated Discord run and teardown](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46511061043/job/142174183313)

- **Passed live:** Early duplicate and 24-hour cooldown messages appeared before the form. The acceptance celebration and Keep Looking confirmation worked. The profile shortcut opened on desktop and tablet, and the tester observed no unwanted mentions on either account. My Squad Is Ready closed only CtrlAltDefeat’s listing, preserved the accepted connection, and kept FiercLioness’s listing active. The private inbox worked with DM delivery unavailable.
- **Runner evidence:** 37 private replies, 2 requests saved, 1 acceptance, 1 decline, 1 early duplicate denial, 1 early decline cooldown denial, 1 Keep Looking confirmation, 2 profile shortcut responses and 1 listing closure. Automatic retention cleanup removed aged synthetic records and preserved an in-window connection. No departure was expected in this retest. The prior live departure check remains the evidence for that flow.
- **Teardown:** The runner recorded completion at 4:11:37 PM ET after `/phase3-finish`. GitHub Actions stopped and forcibly removed the disposable PostgreSQL service container and removed its network at 4:11:38 PM ET. The runner finished successfully. This run did not require successful DM delivery for its focused test result.

### DM delivery finding and disposition at the time of the focused retest

| Diagnostic time (ET) | Failed stage | Discord response |
| --- | --- | --- |
| 3:59:15 PM | Send a message to the validated DM channel | HTTP 403, Discord code `50278` |
| 4:09:53 PM | Send a message to the validated DM channel | HTTP 403, Discord code `50278` |

[Discord’s official error reference](https://github.com/discord/discord-api-docs/blob/main/developers/topics/opcodes-and-status-codes.mdx) describes `50278` as a mutual-server eligibility refusal. Both requests reached Discord’s send endpoint after the application’s eligibility, sandbox membership and DM channel checks passed. The verified sandbox roster included the recipient and the dedicated bot. Discord’s response does not establish the specific privacy setting or platform rule behind its decision. Delivery totals were **zero sent and two unavailable**. Each notice was terminal and the private inbox remained available.

Safest disposition: keep the inbox as the reliable channel, disclose that optional DMs depend on Discord’s settings and eligibility checks, and continue honoring the user's opt-in. Keep this refusal terminal. If live DM delivery later becomes a beta requirement, review the recipient’s sandbox-specific DM setting and the dedicated bot’s guild installation within an approved scope, then run one separately approved check. Keep any later check within the sandbox and under the existing DM opt-in.

### Readiness at the time of the focused retest

The sandbox evidence supports a small, explicitly approved, inbox-first beta with optional best-effort DMs and automatic retention. It does not establish successful live DM delivery or readiness for a beta that promises alerts. Keep member access restricted and obtain explicit release approval for the member scope and beta environment. These results leave all eight approved design decisions in place. Staging v24, production and draft PR #2 were outside this validation. The separately approved single-notification test below records the later finding.

## Single-notification live verification — November 30, 2026 ET

[Single-notification sandbox logs and teardown](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46518169166/job/142199350481)

| Time (ET) | Evidence |
| --- | --- |
| 3:59:15 PM and 4:09:53 PM | In the focused retest above, Discord refused both message sends with HTTP 403 and code `50278` after the sandbox membership and DM-channel checks passed. |
| Before the single-notification run | FiercLioness confirmed the sandbox-specific Direct Messages and Friend Requests setting was off, then enabled it only in the sandbox. Global privacy preferences stayed as they were. The dedicated bot and two authorized accounts were reused. |
| 4:40:45 PM | The runner recorded `send_dm`, outcome `accepted`, HTTP 200. FiercLioness saw the DM at 4:40 PM and confirmed it contained only a generic prompt to open the private inbox. |
| 4:42 PM | FiercLioness confirmed the incoming request was available in the private inbox. |
| 4:43 PM | FiercLioness ran `/phase3-finish`. The successful job recorded 11 private replies, one saved request, one DM sent, zero unavailable, and a successful scheduled cleanup probe. GitHub Actions stopped and removed the job-local PostgreSQL container and its network at 4:43:29 PM. The workflow had no database export or artifact step. |

The observed setting change and before/after delivery are evidence that the sandbox’s server-specific Discord privacy setting caused these two refusals. The runner verified the same dedicated app was present in the shared sandbox and reused its identity for the DM request. The numeric code alone has multiple possible explanations. [Discord’s status reference](https://docs.discord.com/developers/topics/opcodes-and-status-codes) lists a shared-server eligibility refusal, [Discord’s API issue #8238](https://github.com/discord/discord-api-docs/issues/8238) reports the same code with server DMs disabled, and [Discord’s privacy guide](https://support.discord.com/hc/en-us/articles/217916488-Blocking-Privacy-Settings) documents per-server controls.

The draft Settings page now shows this guidance in both preference states. “DM alerts are optional. To get them, turn them on here and allow DMs in this server’s Discord privacy settings. You can turn alerts off anytime and use your private inbox in /squad requests.” The default stays off. Members can fully participate through the private inbox and keep their existing Discord settings. Optional DMs still contain only the generic inbox prompt.

## Limited member beta rollout recommendation — approval pending

The request flow is verified for the two authorized sandbox accounts, including actual DM delivery with compatible Discord settings. The hosted rollout is pending. The existing v24 ingress is single-account listing-only and its worker does not run Phase 3 maintenance. The short-lived test runner requires the exact sandbox roster and uses disposable storage. A separate persistent, private Phase 3 runtime and an authenticated scheduler must be verified before admitting members.

1. **Authorize a private preflight.** Confirm the beta environment, dedicated guild/app and exact allowlist separately from v24. Use only synthetic data while verifying the hosted ingress, least-privilege database grants, guild-scoped commands, private replies and room access. Keep public publishing off. Verify all overdue data is removed by the hosted scheduler, that it catches up after restart, and that Discord departure cleanup works after a missed Gateway event through REST reconciliation.
2. **Confirm privacy behavior.** Record hosted database backup and log retention, backup access, and a restore procedure that purges expired records and departed members before reopening access. Tell members that generic alerts can remain in Discord and any information already viewed or copied is outside automatic deletion. Keep gaming ID sharing voluntary and direct after acceptance. The bot stores and sends no gaming IDs. Community onboarding should default to the private inbox, explain that Discord’s server DM setting can also affect contact from other members, and make notification opt-in a choice.
3. **Request a separate launch approval.** Start with two to five explicitly approved, opted-in participants for seven days in the authorized private environment. Use member IDs for authorization. Preserve the listing experience, the three connection options and the existing retention periods. Keep the cohort fixed during the pilot. Expanding access or moving environments requires another decision.
4. **Monitor without collecting private content.** Check aggregate request/inbox success, private reply errors, terminal DM outcomes, worker heartbeat, overdue deletion counts and completed departure cleanup. Check at launch, after the first scheduled cycle and daily for the pilot. Keep logs free of IDs, message bodies, gaming information and credentials. An isolated Discord DM refusal is expected when a member’s settings disallow delivery and the inbox still works.
5. **Pause or roll back on a privacy or reliability failure.** If access leaks, a public response occurs, a DM is sent without consent, departure cleanup fails, or records remain past retention plus one scheduled cycle, stop Phase 3 ingress and DM delivery. Keep authenticated retention and departure cleanup running, discard outstanding notices so they cannot send on restart, and verify overdue data is removed. Disable or remove Phase 3 command registration if needed. Restore the last verified private Phase 3 configuration only after diagnosis, cleanup verification and owner approval. Leave v24 and production in place.

The coordinated sandbox live runs verify desktop/tablet access, identity disclosure, durations and presets, private inbox, acceptance and decline, clickable profiles and the three guided connection choices, voice access, independent listing closure, early duplicate and decline denials, DM delivery and fallback, and real departure plus scheduled retention cleanup. Disposable tests additionally exercise withdrawal, blocking/unblocking, pausing, opt-out, daily limits, exact cooldown and retention boundaries, authorization and simultaneous actions. Hosted backup retention, hosted scheduling and restart behavior, and beta-environment permissions remain release checks. These activities require separate approval. No additional live session, deployment or access change is part of this follow-up.

## Hosted preflight — November 30, 2026 ET

Scope is synthetic preflight on the Phase 3 branch. Member beta release requires separate approval.

### Hosting and capacity

The connected Supabase organization reports the Free plan. Its two active projects are Den Missions 2.0 and Den Matchmaker Staging. Those fill the [two-project allowance](https://supabase.com/docs/guides/platform/billing-on-supabase#free-plan). There is no spare project in the connected inventory. Keep both active. A schema inside either project shares its lifecycle and provider backups and requires changing a protected project. A short-lived GitHub Actions database is suitable for synthetic testing. GitHub can delay or drop [scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule), and the runner has no persistent database.

Preferred design when a separate host is available is a dedicated PostgreSQL database plus short-lived Discord-signed HTTP ingress. Run scheduled deletion in PostgreSQL using [Cron](https://supabase.com/docs/guides/cron) or an equivalent authenticated scheduler. Run bounded membership reconciliation and opt-in DM delivery separately from ingress. A Discord Gateway connection can accelerate departure cleanup on an appropriate host. Supabase Free [limits Edge workers to 150 seconds](https://supabase.com/docs/guides/functions/limits), so scheduled Discord REST membership checks are required for reliable cleanup on that design. Reuse the dedicated Discord test application and exact approved accounts for synthetic verification. The existing Phase 3 schema migration rejects every database name except `matchmaker_test`; a hosted version needs its own reviewed, project-bound migration, least-privilege runtime roles and independent enable controls. Leave the test-only guard in place.

[Supabase Free does not provide scheduled database backups](https://supabase.com/kb/faqs/platform/free-plan-backups) and publishes short platform log retention on its [pricing page](https://supabase.com/pricing). A Free project can pause after a week of insufficient activity. Before member data is admitted, verify actual retention, access and provider restore behavior on the selected host. For the pilot, prefer restoring the reviewed application and empty schema without exporting private rows. If a data-bearing restore is permitted, keep access closed, suppress stale notices, purge expired data and reconcile guild membership before serving any records. Synthetic backups may be used for the preflight. App logs should contain only fixed outcomes and aggregate health. A generic DM or a gaming ID voluntarily exchanged directly can remain in Discord or with the recipient.

### Hosted acceptance checks for a future isolated project

- Prove the host and database identity before connecting. Run with only the two approved sandbox accounts. Test wrong account, wrong guild, unsigned ingress and anonymous database access. Inspect private replies, private inbox and voice-room access.
- Verify both consent states. A member can use the inbox with DMs off. Deliver only a generic prompt after explicit opt-in and Discord eligibility. Verify opt-out, no automatic retries after a refused or uncertain send, and no public publishing path.
- Confirm the authenticated scheduler retires aged outcomes, connections, drafts, notices and quota bookkeeping, as well as the listing and replay data governed by the existing listing feature. Test missing scheduler credentials and an interrupted cycle. Compare overdue counts before and after recovery.
- Restart the hosted worker after a notice claim. Check inbox state, no DM replay, scheduler catch-up and a missed-member departure recovered by Discord REST. Treat throttling or inconclusive API replies as unknown and retry reconciliation. Verify confirmed departure removes related requests, drafts, notices, blocks and preferences and closes the departing user’s listing for normal listing retention.
- Rehearse rollback with synthetic data. Stop Phase 3 ingress and DM delivery everywhere and wait for active delivery calls to settle. Mark queued and claimed notices unavailable, with a database identity authorized for the isolated queue only. Keep retention and departure checks active. Confirm rollback does not resume retired notices. Pin a known-good deployment version and verify health, membership and storage state before reopening. Reopening requires owner approval.

### Pilot operation

Run for seven days with two to five individually approved volunteers. Two is sufficient. Keep the cohort fixed and publishing off. At launch, after the first five-minute retention cycle and once each day, inspect aggregate request and inbox outcomes, DM outcome counts, last successful cleanup and reconciliation, overdue counts and deployment health. Use a content-free daily pass/fail record. Keep participant identities out of metrics and route volunteered feedback privately.

Pause on a privacy incident, an unauthorized/public response, an unconsented DM, an unrecovered confirmed departure, overdue data remaining more than one successful cleanup cycle past its deadline, or two missed cleanup/reconciliation cycles. Stop Phase 3 ingress and DM delivery while cleanup continues. A terminal Discord DM refusal with a working inbox is an expected privacy outcome. Complete the pilot after seven days if at least two volunteers exercised a private request and response, the inbox and preference controls worked, no privacy or deletion issue is open, and the end-of-pilot cleanup check passes. Summarize feedback, close pilot access unless separately extended, and keep automatic cleanup running through the remaining retention windows. Participation alone does not authorize expanding access.

## Neon Free synthetic preflight preparation — November 30, 2026 ET

The owner approved one owner-controlled Neon Free account and one dedicated project for synthetic data. Member access and launch have separate approval. The signup page requires the owner to choose the sign-in method and accept Neon's terms. Account and project verification are pending.

### Project and quota checks

Use one dedicated project with one PostgreSQL compute. The Neon Console requires PostgreSQL 18 for Functions on this project, so test on both PostgreSQL 17 and 18. Confirm the organization is on Free, there is no payment method or upgrade, HTTP Functions and scheduled triggers are available, and the compute minimum and maximum can both be held at 0.25 CU. If a required capability would require paid capacity, stop for review. Use no project copies, additional computes, paid add-ons, or GitHub organization-wide integration. Record the project allocation time so the budget includes preflight and idle periods.

The offline ingress adapter rejects a configuration that would admit activity beyond 70 of the 100 monthly database CU-hours under the conservative assumption that allocation stays continuously active from creation at 0.25 CU. It limits an activity window to seven days. At the cutoff, ingress returns HTTP 503 without consulting PostgreSQL. Maintenance runs on its own schedule and has a separate gate for DM delivery. The 30 CU-hour reserve includes 73 hours (18.25 CU-hours) for cleanup of the final accepted connections through the next scheduled cycle and 11.75 CU-hours of operating margin. Five-minute maintenance can keep the database warm, so do not count on idle savings. The cutoff is meaningful only with the verified single-compute cap and correct allocation time.

Monitor the actual compute, storage, public transfer and function meters before and during the pilot. Reserve headroom across all meters for cleanup. Pause ingress and DM delivery early on unexpected usage, a missed maintenance heartbeat, or a discrepancy from the cap. Keep maintenance running and confirm overdue counts return to zero after restart. Track daily aggregate counts and heartbeat timestamps. Do not log Discord IDs, URLs with IDs, tokens, request content or database errors. A Free quota suspension can prevent even cleanup, so an end-to-end hosted pause and recovery demonstration is required before admitting volunteers.

### Remaining hosted verification

1. Confirm restore history can be set to zero and inspect what the provider retains separately in logs. Use only synthetic records for any restore tests. Keep member-data snapshots and exports disabled. Recover from reviewed code and empty schema for the pilot.
2. Create separate deployment roles for the signed interaction handler and the retention worker. Apply a reviewed migration bound to the new project. Keep the disposable-only migration guard in place. Reuse both approved accounts and the existing sandbox. Confirm the dedicated application belongs to the owner, the guild roster and room permissions match, and public publishing is absent. Record the test application's existing endpoint state for rollback. The prior Gateway runner requires a blank endpoint and must stay stopped while the sandbox app uses the HTTP endpoint.
3. Validate a Discord-signed PING and manual interactions using the two authorized synthetic accounts. Measure client-observed latency after idle cold starts and under normal activity. Discord's initial deadline is three seconds. Verify wrong-account/wrong-guild denials, private replies, default-off DM consent, generic alerts and private inbox fallback.
4. Use a dedicated scheduled Function with the exact Neon trigger identifier and no public command path. Confirm Neon strips client-supplied trigger headers by sending a negative request to the deployed Function. Verify automatic deletion, a missed run followed by catch-up, duplicate notice suppression after restart, listing retention, and confirmed Discord departure with the Gateway offline. An inconclusive lookup must not delete anything.
5. Rehearse rollback. Pause ingress and opt-in delivery, retire outstanding notices, keep retention and membership checks active, and redeploy the reviewed revision from Git. Confirm that old notices cannot send after rollback. Document actual usage and restore proof before requesting launch approval.

The new adapters and tests are branch-only preparation. They do not provision or deploy anything and are not proof of hosted timing, scheduler behavior, billing settings or retention.

### Neon project provisioning — November 30, 2026 ET

Verified in the owner's Neon Console: the organization is on Free and began with no projects. Created one project, **Den Matchmaker Phase 3**, with PostgreSQL **18** in AWS US East 1 (N. Virginia). The pg17 creation form explicitly said Functions requires pg18. Only Postgres and Functions were selected. The project’s one compute read back as **0.25 CU** fixed, with the Free plan’s five-minute scale-to-zero. The project history window read back at **0h** after Save. This was set before importing schema or synthetic data. No payment method or upgrade was used. This project is separate from Den Missions 2.0, the live Discord server and Supabase staging v24. The new project's default Neon branch is labeled `production` by Neon and belongs only to the synthetic project.

The branch Functions dashboard is available and points to CLI deployment. Checkout and PostgreSQL compatibility checks use the disposable GitHub Actions database only. Hosted testing starts after PostgreSQL 18 compatibility is confirmed and the project deployment is authenticated and isolated.

[PostgreSQL 17 and 18 compatibility](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46532512432): both full disposable integration jobs succeeded, including signed requests, opt-in and inbox handling, retention and restart recovery. No Discord call or schema change was made on Neon.

CLI access requires a temporary project-scoped Neon API key for **Den Matchmaker Phase 3**, entered directly as the GitHub `phase3-live` environment secret `PHASE3_NEON_API_KEY`. The read-only settings workflow requires the exact authorized branch and a separate exact start commit. It checks the expected project and sole compute, zero restore history, and whether the scoped key can access the Functions and native trigger APIs. It does not deploy, create a trigger, retrieve database credentials, or change GitHub or Discord settings.

### Hosted synthetic verification — November 30, 2026 ET

- [Read-only configuration check](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46534491869) verified the exact Phase 3 project and sole compute, PostgreSQL 18, North Virginia, zero restore history, fixed 0.25 CU and access to Functions and native triggers with the project-scoped key.
- The dedicated database migration succeeded with separate command and maintenance roles. Checks denied publishing and bulk cleanup to the command role, permitted cleanup to the worker, and denied direct access to the anonymous role. The hosted HTTPS and native schedule probes used generated signing keys, synthetic account IDs and no real DM transport.
- [Cold timing check](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46537743809) verified the compute reached idle before the first signed request to a fresh revision. It returned a private reply in 923 ms and the run verified HTTP 503 after disabling intake. This measures the hosted synthetic HTTPS path.
- [Native schedule evidence](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46536731736) recorded deletion of an accepted connection older than 72 hours, preservation of an in-window connection and disabling the temporary trigger. Sampled Neon Function logs show fixed app-status labels and invocation records without the seeded test names or preference values. The broader rerun and closed-state audit verify recovery and fixture disposal separately.
- Neon platform rollout delays, fresh synthetic replay IDs, and the documented function slug length limit required corrections to the test harness. Each new maintenance deployment explicitly resets the simulated departure flag before seeding retention fixtures because Neon preserves unspecified variables across deployments. The project-scoped deployment key can be revoked after the preflight and any separately approved sandbox check is complete.
