# Phase 3 isolated Discord test

This uses a short-lived GitHub Actions runner and its disposable PostgreSQL database. The Discord app uses the Gateway and keeps its Interactions Endpoint URL blank. The test app and test server are dedicated to this exercise.

## One-time setup

1. As FiercLioness, create a private Discord server named **Den Matchmaker Phase 3 Sandbox**. Invite only your CtrlAltDefeat account. Create one text channel named **phase3-checks** and three voice channels named **Squad Room 1**, **Squad Room 2**, and **Gaming Lounge**. Give both test accounts permission to view the text channel, use slash commands, and join the voice rooms.
2. In the Discord Developer Portal, use the separate application named **Den Matchmaker Phase 3 Test**. Configure guild installation only, keep **Public Bot** off, leave **Interactions Endpoint URL** blank, and enable **Server Members Intent**. Install it only in the dedicated sandbox using the `bot` and `applications.commands` scopes. It does not need Administrator permissions.
3. Save the new bot token as the **PHASE3_BOT_TOKEN** secret in the GitHub repository environment **phase3-live**. Restrict that environment to the `feature/request-to-squad-up-phase-3` branch. Enter the token directly in GitHub’s secret field. Keep it out of chat, screenshots, commits, and shell history. The operator saves the two verified Discord account IDs, owner first, in the `PHASE3_TEST_ACCOUNT_IDS` environment secret. The runner requires exact IDs and checks that the approved owner owns both the app and sandbox.
4. Obtain FiercLioness’s explicit approval for a new live session. After approval, the operator can push an empty commit with the exact message `Start approved Phase 3 live test` to the isolated branch. Ordinary pushes skip the live job. Run Discord commands only in the sandbox’s **#phase3-checks** channel after the operator confirms **READY**.

## One combined Discord session

1. **FiercLioness** runs `/squad requests` → **Settings** → **Enable DM notifications**. Then create a listing for **Call of Duty (TEST)** on **Xbox**, **Casual**, **Optional mic**, **ET**, **Friday evening (TEST)**. Press **Save My Listing**.
2. **CtrlAltDefeat** runs `/squad list` → **Request to Squad Up**. Check that the menu shows **2, 24 and 36 hours**. Choose **Play Now**, pick a preset, check that the preview discloses your Discord username, then press **Send Request**. Try the same request again while it is pending. Check **Outgoing** in `/squad requests`. The duplicate should be rejected.
3. **FiercLioness** checks for the bot’s generic DM and opens `/squad requests`. Check for the requester name, preset, pending status and expiry, and **Only you can see this**. Press **Accept**, then open **Connect on Discord**, **Exchange Gaming IDs**, and **Meet in a Squad Room**. Check the COD guidance and join a test voice room from the link with both accounts. Use fictional gaming information only. If you try direct exchange, use **Phase3Sample#0000000** in a private conversation between your test accounts.
4. **FiercLioness** chooses **Keep Looking** so the listing stays available for one last request. **CtrlAltDefeat** sends another request using **Plan Ahead** and **No additional message**. **FiercLioness** declines it. **CtrlAltDefeat** checks Outgoing for the decline and tries one more request to confirm the cooldown.
5. **CtrlAltDefeat** leaves **Den Matchmaker Phase 3 Sandbox**. Wait for the operator to confirm the live departure signal and cleanup, then **FiercLioness** runs `/phase3-finish`. The temporary test database is discarded when the job closes.

## Resuming after the initial live checks

The [first live run](https://github.com/fierclioness/lioness-den-squad-finder/actions/runs/46349335851) verified the roster, channel permissions, guild-only commands and scheduled cleanup. The testers confirmed that FiercLioness's listing was visible and that **Request to Squad Up** appeared. The first run recorded seven private replies and then expired before the request flow was completed.

On a resumed run, the disposable database already contains the synthetic listing. FiercLioness chooses whether to re-enable DM notifications. CtrlAltDefeat opens a fresh **/squad list** and continues at **Request to Squad Up**. The run prints the new 45-minute window's end time.

## Evidence and test limits

The job checks the exact two-account roster, app separation, slash command scope, voice-channel permissions, successful private replies, DM delivery, accept and decline, connection choices, blocked requests, real server departure, and the scheduled cleanup of pre-aged synthetic records. The existing disposable PostgreSQL suite covers the full duration and quota boundaries, simultaneous operations, block and pause, DM opt-out and delivery failure, listing close, and retention. There is no 24- or 72-hour wait for the test.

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
