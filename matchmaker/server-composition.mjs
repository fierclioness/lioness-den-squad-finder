// Review-only server composition. No credentials and NO network side effects.
// A deployment must pass a trustworthy private DB query(sql, params) function.
// Live member posting is intentionally NOT implemented here.
import {makePostgresMatchmakerStore} from "./postgres-store-adapter.mjs";
import {makeMatchmakerDispatcher} from "./command-dispatcher.mjs";
import {makeMatchmakerHttpHandler} from "./http-handler.mjs";
import {makeResponseTimingProbe} from "./response-timing.mjs";
import {makeRequestDispatcher} from "./requests/dispatcher.mjs";
import {makeRequestStore} from "./requests/store.mjs";

/** @param {{publicKeyHex:string,query:Function,enabled?:boolean,publishingEnabled?:boolean,allowedTesterIds?:Set<string>|null,clock?:()=>number,onTiming?:(result:any)=>void,requestsEnabled?:boolean,requestRoomLinks?:Record<string,string>,requestProfileShortcutEnabled?:boolean,guildId?:string}} config */
export function makeMatchmakerServer({publicKeyHex,query,enabled=false,publishingEnabled=false,allowedTesterIds=null,clock=()=>Date.now(),onTiming=()=>{},requestsEnabled=false,requestRoomLinks={},requestProfileShortcutEnabled=false,guildId}){
  if (typeof query !== "function") throw Error("Private database query connector required");
  if (enabled !== true && enabled !== false) throw Error("Feature gate must be a boolean");
  if (typeof publishingEnabled !== "boolean" || (publishingEnabled && !enabled))
    throw Error("Publishing requires an explicitly enabled, reviewed command flow");
  if (typeof requestsEnabled !== "boolean" || (requestsEnabled && (!enabled || publishingEnabled || !allowedTesterIds?.size)))
    throw Error("Squad requests require explicitly authorized private testing");
  if(typeof requestProfileShortcutEnabled!=="boolean"||(requestProfileShortcutEnabled&&!requestsEnabled))
    throw Error("The profile shortcut requires the private request flow");
  const store=makePostgresMatchmakerStore({query,publishingEnabled,guildId});
  const existing=makeMatchmakerDispatcher({store,publishingEnabled,guildId});
  const requests=requestsEnabled?makeRequestDispatcher({
    store:makeRequestStore({query,allowedTesterIds}),listingStore:store,roomLinks:requestRoomLinks,
    profileShortcutEnabled:requestProfileShortcutEnabled
  }):null;
  const handler=makeMatchmakerHttpHandler({
    publicKeyHex,
    clock,
    claimReplay:store.claimReplay, // Postgres primary key, persistent across workers
    dispatch:requests?async input=>(await requests(input))??existing(input):existing,
    enabled,
    allowedTesterIds,
    requestsEnabled,
    guildId
  });
  return makeResponseTimingProbe({handler,onResult:onTiming});
}
