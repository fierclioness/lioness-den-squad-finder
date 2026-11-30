# Phase 3 isolated Discord test

This uses a short-lived GitHub Actions runner and its disposable PostgreSQL database. The Discord app uses the Gateway and keeps its Interactions Endpoint URL blank. The test app and test server are dedicated to this exercise.

## One-time setup

1. As FiercLioness, create a private Discord server named **Den Matchmaker Phase 3 Sandbox**. Invite only your CtrlAltDefeat account. Create one text channel named **phase3-checks** and three voice channels named **Squad Room 1**, **Squad Room 2**, and **Gaming Lounge**. Give both test accounts permission to view the text channel, use slash commands, and join the voice rooms.
2. In the Discord Developer Portal, use the separate application named **Den Matchmaker Phase 3 Test**. Configure guild installation only, keep **Public Bot** off, leave **Interactions Endpoint URL** blank, and enable **Server Members Intent**. Install it only in the dedicated sandbox using the `bot` and `applications.commands` scopes. It does not need Administrator permissions.
3. Save the new bot token as the **PHASE3_BOT_TOKEN** secret in the GitHub repository environment **phase3-live**. Restrict that environment to the `feature/request-to-squad-up-phase-3` branch. Enter the token directly in GitHub’s secret field. Keep it out of chat, screenshots, commits, and shell history. The operator saves the two verified Discord account IDs, owner first, in the `PHASE3_TEST_ACCOUNT_IDS` environment secret. The runner requires exact IDs and checks that the approved owner owns both the app and sandbox.
4. Obtain FiercLioness’s explicit approval for a new live session and coordinate the start with her availability. Both approved accounts must be back in the isolated sandbox before starting. After approval, the operator can push an empty commit with the exact message `Start approved Phase 3 live test` to the isolated branch. Ordinary pushes skip the live job. Run Discord commands only in the sandbox’s **#phase3-checks** channel after the operator confirms **READY**.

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
