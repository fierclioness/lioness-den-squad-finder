export const SANDBOX_APP = "Den Matchmaker Phase 3 Test";
export const SANDBOX_GUILD = "Den Matchmaker Phase 3 Sandbox";
export const SANDBOX_TEXT = "phase3-checks";
export const SANDBOX_ROOMS = Object.freeze(["Squad Room 1","Squad Room 2","Gaming Lounge"]);
export const SYNTHETIC_GAMES = Object.freeze(["Call of Duty (TEST)","Sea of Thieves (TEST)"]);
export const SYNTHETIC_TIMES = Object.freeze(["Friday evening (TEST)","Saturday morning (TEST)"]);

const existingApps=new Set(["1572772707542507580","1571640884087357510"]);
const existingGuilds=new Set(["1546529497925296199","1465747697071034615"]);
const snowflake=/^[0-9]{15,22}$/;
const exactId=value=>typeof value==="string"&&snowflake.test(value);

export function assertSandboxApplication(app) {
  if(!exactId(app?.id)||existingApps.has(app.id)||app.name!==SANDBOX_APP||
     app.bot_public!==false||app.interactions_endpoint_url)
    throw Error("Use a private, separate Phase 3 application with its interaction endpoint blank.");
}

export function verifySandboxGuild({guilds,members,appId}) {
  if(!exactId(appId)||!Array.isArray(guilds)||guilds.length!==1)
    throw Error("The Phase 3 bot must be installed in exactly one private test server.");
  const guild=guilds[0];
  if(!exactId(guild?.id)||existingGuilds.has(guild.id)||guild.name!==SANDBOX_GUILD)
    throw Error("The bot is not in the dedicated Phase 3 sandbox.");
  if(!Array.isArray(members)||members.length!==3||members.some(m=>!exactId(m?.id)))
    throw Error("The sandbox must contain only the bot and the two authorized test accounts.");
  const bots=members.filter(m=>m.bot===true);
  const accounts=members.filter(m=>m.bot===false);
  if(bots.length!==1||bots[0].id!==appId||accounts.length!==2)
    throw Error("The two testers must be distinct human-controlled Discord accounts.");
  const owner=accounts.find(m=>m.username?.toLowerCase()==="fierclioness"&&m.id===guild.ownerId);
  const tester=accounts.find(m=>m.username?.toLowerCase()==="ctrlaltdefeat"&&m.id!==guild.ownerId);
  if(!owner||!tester||owner.id===tester.id)
    throw Error("The Discord account handles or sandbox ownership did not match the approved testers.");
  return {guildId:guild.id,ownerId:owner.id,testerId:tester.id,accountIds:new Set([owner.id,tester.id])};
}

export function allowedSyntheticListing(options) {
  if(options?.[0]?.name!=="create")return true;
  const fields=options[0].options;
  if(!Array.isArray(fields))return false;
  const game=fields.find(f=>f.name==="game")?.value;
  const availability=fields.find(f=>f.name==="availability")?.value;
  return SYNTHETIC_GAMES.includes(game)&&SYNTHETIC_TIMES.includes(availability);
}
