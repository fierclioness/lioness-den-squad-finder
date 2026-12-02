# Private squad listings

## Member instructions

- `/squad create` — Enter your game, platform, vibe, mic preference, time zone and availability. Review the private preview. Choose **Save My Listing** to share those preferences with eligible members, or **Cancel**. Keep personal contact information out of the fields.
- `/squad mine` — Check your active listing privately.
- `/squad list` — Browse active gaming preferences in a reply only you can see. The bot sends no introductions or DMs.
- `/squad close` — Remove your own listing from browsing immediately. Listings otherwise expire after 36 hours. Database cleanup runs every 15 minutes once a closed or expired listing has aged 24 hours.

## Operator instructions

Current staging v25 runs the original owner-only flow. This release branch is undeployed. The live Pride Onboarding Tracker command #1 assigns Pride Member role 1546659857875079290 in guild 1546529497925296199. The new opt-in gate reads role IDs in each signed interaction, including buttons. In member mode even the tester needs the role. The existing tester secret must still hold one valid ID.

Before enabling: verify listing 11 is absent from the base table after the December 3 19:30 UTC cleanup, along with its related rows. Obtain explicit owner approval. On isolated Matchmaker staging only, deploy the candidate with DEN_MATCHMAKER_PRIDE_ACCESS unset/false first. Keep publishing hard-coded false and the worker inert. Verify the command is visible and usable by Pride Member in the chosen member channel before announcing. If Discord's existing command restrictions require adjustment, obtain explicit approval for that change. Activate with DEN_MATCHMAKER_PRIDE_ACCESS=true and DEN_MATCHMAKER_COMMANDS_ENABLED=true only within the approved scope. Verify the approved member can use the private list and a nonmember is denied. Retain the original manual Squad Finder.

Emergency stop: set DEN_MATCHMAKER_COMMANDS_ENABLED=false on isolated Matchmaker, ensure the new environment is loaded, and check a signed command and pending button cannot perform listing actions. Leave database retention jobs active. To restore owner-only mode, turn DEN_MATCHMAKER_PRIDE_ACCESS off, verify the single owner tester configuration, then re-enable commands. The previous deployed v25 is also an owner-only rollback target.
