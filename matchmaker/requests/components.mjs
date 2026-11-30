export const DURATIONS = Object.freeze([
  {label:"🔥 Play Now · 2 hours",value:"2"},
  {label:"🎮 Play Today · 24 hours",value:"24"},
  {label:"📅 Plan Ahead · 36 hours",value:"36"}
]);
export const PRESETS = Object.freeze([
  "No additional message",
  "Just looking for some chill games!",
  "Need another teammate?",
  "Let's learn the game together!",
  "Ready to catch some wins?",
  "Good vibes, laughs and gaming!",
  "Let's plan a gaming session!"
]);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const USERNAME = /^[a-zA-Z0-9_.]{2,32}$/;

const buttons = Object.freeze({
  start:"Request to Squad Up", send:"Send Request", cancel:"Cancel",
  accept:"Accept", decline:"Decline", withdraw:"Withdraw", block:"Block requests",
  inbox:"Incoming", sent:"Outgoing", settings:"Settings",
  previous:"Previous", next:"Next", listing:"Browse listings",
  discord:"Connect on Discord", ids:"Exchange Gaming IDs", rooms:"Meet in a Squad Room",
  keep:"Keep Looking", close:"My Squad Is Ready", pause:"Pause incoming", resume:"Resume incoming",
  dmOn:"Enable DM notifications", dmOff:"Turn off DMs", connect:"Connection options"
});
const requestRefActions = new Set(["start","send","cancel","accept","decline","withdraw","block",
  "discord","ids","rooms","keep","close","connect"]);
const pageActions = new Set(["inbox","sent","listing","previous","next"]);
const directActions = new Set(["settings","pause","resume","dmOn","dmOff"]);
const page = /^(0|[1-9]\d{0,3})$/;

export function decodeRequestId(value) {
  if (typeof value !== "string" || value.length > 100) return null;
  const [prefix,action,reference,arg,extra] = value.split(":");
  if (prefix !== "rs" || extra !== undefined) return null;
  if ((requestRefActions.has(action)||action==="duration") && UUID.test(reference??"") && arg===undefined)
    return {action,reference};
  if (action==="preset" && UUID.test(reference??"") && DURATIONS.some(x=>x.value===arg))
    return {action,reference,arg};
  if (pageActions.has(action) && page.test(reference??"") &&
      ((["previous","next"].includes(action)&&["list","in","out"].includes(arg)) ||
       (!["previous","next"].includes(action)&&arg===undefined)))
    return {action,reference,arg};
  if (directActions.has(action) && reference===undefined) return {action};
  return null;
}

// The signed gateway accepts typed component IDs only. It builds the visible
// labels/options here and never accepts arbitrary Discord component payloads.
export function renderRequestComponents(rows) {
  if (!Array.isArray(rows) || rows.length > 5) throw Error("Invalid request component rows");
  return rows.map(row=>{
    if (!Array.isArray(row) || row.length===0 || row.length>5) throw Error("Invalid request component row");
    const components=row.map(custom_id=>{
      const parsed=decodeRequestId(custom_id);
      if(!parsed)throw Error("Invalid request component");
      const {action}=parsed;
      if(action==="duration"||action==="preset"){
        if(row.length!==1)throw Error("A select requires its own row");
        const options=action==="duration"?DURATIONS:PRESETS.map((label,i)=>({label,value:String(i)}));
        return {type:3,custom_id,options,min_values:1,max_values:1,
          placeholder:action==="duration"?"Choose when you want to play":"Choose an optional message"};
      }
      return {type:2,custom_id,label:buttons[action],style:["send","accept"].includes(action)?3:2};
    });
    return {type:1,components};
  });
}
