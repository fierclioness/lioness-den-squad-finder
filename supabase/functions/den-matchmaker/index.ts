// Isolated staging ingress for the single-account private-listing beta.
// Incoming Discord interactions are authenticated by raw Ed25519 signatures.
import pg from "npm:pg@8.16.3";
import {makeMatchmakerServer} from "../../../matchmaker/server-composition.mjs";
import {stagingHealthResponse} from "../../../matchmaker/staging-health.mjs";
import {resolvePrivateDatabaseUrl, resolveStagingTesterId} from "../../../matchmaker/staging-runtime-config.mjs";
const key=Deno.env.get("DEN_MATCHMAKER_DISCORD_PUBLIC_KEY") ?? "";
const url=resolvePrivateDatabaseUrl((name:string)=>Deno.env.get(name),{useDriverTlsForBuiltin:true});
const enabled=Deno.env.get("DEN_MATCHMAKER_COMMANDS_ENABLED")==="true";
const testerId=resolveStagingTesterId(Deno.env.get("DEN_MATCHMAKER_TESTER_IDS"));
const allowedTesterIds=new Set(testerId===null?[]:[testerId]);
function unavailable():Response {
 return new Response(JSON.stringify({error:"Not configured"}),{status:503,
  headers:{"content-type":"application/json","cache-control":"no-store"}});
}
const configured=/^[a-f0-9]{64}$/i.test(key)&&/^(postgresql|postgres):\/\//.test(url)&&
  (!enabled||testerId!==null);
if(!configured){
 Deno.serve((request:Request)=>stagingHealthResponse(request,{commandsEnabled:enabled,configured:false})??unavailable());
}else{
 const pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:1000,
  idleTimeoutMillis:1000,ssl:{rejectUnauthorized:true}});
 const server=makeMatchmakerServer({
  publicKeyHex:key,
  query:(sql:string,params:unknown[])=>pool.query(sql,params),
  enabled,
  publishingEnabled:false,
  prideMemberAccess:Deno.env.get("DEN_MATCHMAKER_PRIDE_ACCESS")==="true",
  allowedTesterIds
 });
 // A static GET health must remain available in BOTH disabled and tester-enabled modes.
 // It never bypasses signature validation for POST interactions.
 Deno.serve((request:Request)=>stagingHealthResponse(request,{commandsEnabled:enabled})??server(request));
}
