# Phase 3 isolated Discord test

This uses a short-lived GitHub Actions runner and its disposable PostgreSQL database. The Discord app uses the Gateway and keeps its Interactions Endpoint URL blank. The test app and test server are dedicated to this exercise.

## One-time setup

1. As FiercLioness, create a private Discord server named **Den Matchmaker Phase 3 Sandbox**. Invite only your CtrlAltDefeat account. Create one text channel named **phase3-checks** and three voice channels named **Squad Room 1**, **Squad Room 2**, and **Gaming Lounge**. Give both test accounts permission to view the text channel, use slash commands, and join the voice rooms.
2. In the Discord Developer Portal, use the separate application named **Den Matchmaker Phase 3 Test**. Configure guild installation only, keep **Public Bot** off, leave **Interactions Endpoint URL** blank, and enable **Server Members Intent**. Install it only in the dedicated sandbox using the `bot` and `applications.commands` scopes. It does not need Administrator permissions.
3. Save the new bot token as the **PHASE3_BOT_TOKEN** secret in the GitHub repository environment **phase3-live**. Restrict that environment to the `feature/request-to-squad-up-phase-3` branch. Enter the token directly in GitHub’s secret field. Keep it out of chat, screenshots, commits, and shell history. The operator saves the two verified Discord account IDs, owner first, in the `PHASE3_TEST_ACCOUNT_IDS` environment secret. The runner requires exact IDs and checks that the approved owner owns both the app and sandbox.
4. Tell the project operator when setup is complete. They can rerun the GitHub job, read the setup checks, and tell you when **READY** appears. Run Discord commands only in the sandbox’s **#phase3-checks** channel.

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
