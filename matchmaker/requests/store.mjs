const discordId = /^[0-9]{15,22}$/;

export function makeRequestStore({query, allowedTesterIds}) {
  if (typeof query !== "function" || !(allowedTesterIds instanceof Set) ||
      allowedTesterIds.size === 0 || [...allowedTesterIds].some(id=>typeof id!=="string"||!discordId.test(id))) {
    throw Error("Private request storage requires an explicit test audience");
  }
  const audience = [...allowedTesterIds];
  async function rows(sql, params = []) {
    const result = await query(sql, params);
    if (!Array.isArray(result?.rows)) throw Error("Invalid private storage response");
    return result.rows;
  }
  async function result(sql, params) {
    return (await rows(sql, params))[0]?.result ?? null;
  }
  const visibleStatus = "case when status = 'pending' and expires_at <= clock_timestamp() then 'expired' else status end";
  const visibleRetention = `clock_timestamp() < case
    when status = 'pending' then expires_at + interval '24 hours'
    when status = 'accepted' then resolved_at + interval '72 hours'
    else resolved_at + interval '24 hours' end`;
  const visibleRequest = `sender=any($2::text[]) and recipient=any($2::text[])
    and $1 in (sender,recipient) and ${visibleRetention}`;
  const privateFields = `id, sender=$1 as outgoing, game, platform, preset, expires_at,
    ${visibleStatus} as status,
    case when recipient=$1 or status='accepted' then sender_username end as sender_username,
    case when sender=$1 and status='accepted' then recipient_username end as recipient_username`;
  const visibleNotice = `r.sender=any($1::text[]) and r.recipient=any($1::text[]) and p.dm_opt_in
    and n.created_at > clock_timestamp() - interval '15 minutes'
    and not matchmaker_requests.is_blocked(r.sender,r.recipient)
    and (n.kind='outcome' or (r.status='pending' and r.expires_at>clock_timestamp()))`;
  const noticeJoins = `join matchmaker_requests.requests r on r.id=n.request_id
    join matchmaker_requests.preferences p on p.member_id =
     case n.kind when 'incoming' then r.recipient else r.sender end`;

  return Object.freeze({
    browse: (actor, page) => rows(
      `select l.request_reference, l.game,l.platform,l.vibe,l.mic,l.timezone,l.availability,
              l.owner_discord_id=$1 as own, count(*) over ()::integer as total
       from matchmaker_internal.squad_listings l
       where $1=any($2::text[]) and l.owner_discord_id=any($2::text[])
        and l.status='active' and l.expires_at>clock_timestamp()
       order by l.created_at desc,l.id desc limit 1 offset $3`, [actor,audience,page]),
    requestGate: (actor, listing) => result(
      "select matchmaker_requests.request_gate($1,$2::uuid,$3::text[],clock_timestamp()) as result",
      [actor,listing,audience]),
    prepare: (actor, username, listing, hours, preset) => result(
      "select matchmaker_requests.prepare_request($1,$2,$3::uuid,$4::smallint,$5::smallint,$6::text[]) as result",
      [actor,username,listing,hours,preset,audience]),
    cancel: (actor,draft) => result(
      "delete from matchmaker_requests.drafts where id=$2::uuid and sender=$1 and $1=any($3::text[]) returning true as result",
      [actor,draft,audience]),
    send: (actor, draft) => result(
      "select matchmaker_requests.send_request($1,$2::uuid,$3::text[]) as result",[actor,draft,audience]),
    inbox: (actor, direction, page) => rows(
      `select ${privateFields},count(*) over ()::integer as total
       from matchmaker_requests.requests where ${visibleRequest}
        and case $3 when 'out' then sender=$1 else recipient=$1 end
        and not matchmaker_requests.is_blocked(sender,recipient)
       order by created_at desc,id desc limit 1 offset $4`,[actor,audience,direction,page]),
    connection: async (actor, id) => (await rows(
      `select ${privateFields},case when sender=$1 then recipient else sender end as counterpart_id
       from matchmaker_requests.requests where ${visibleRequest}
       and id=$3::uuid and status='accepted' and not matchmaker_requests.is_blocked(sender,recipient)`,
      [actor,audience,id]))[0] ?? null,
    decide: (actor, id, decision, username) => result(
      "select matchmaker_requests.decide_request($1,$2::uuid,$3,$4,$5::text[]) as result",
      [actor,id,decision,username,audience]),
    blockRequest: (actor,id) => result(
      "select matchmaker_requests.block_from_request($1,$2::uuid,$3::text[]) as result",[actor,id,audience]),
    blockMember: (actor,other,on) => result(
      "select matchmaker_requests.set_block($1,$2,$3,$4::text[]) as result",[actor,other,on,audience]),
    preferences: async actor => (await rows(
      "select incoming_paused,dm_opt_in from matchmaker_requests.preferences where member_id=$1 and $1=any($2::text[])",
      [actor,audience]))[0] ?? {incoming_paused:false,dm_opt_in:false},
    setPreferences: (actor,paused,dm) => result(
      "select matchmaker_requests.set_preferences($1,$2,$3,$4::text[]) as result",[actor,paused,dm,audience]),
    claimNotice: async () => (await rows(
      `with next_notice as (
       select n.id,p.member_id from matchmaker_requests.notices n ${noticeJoins}
        where n.state='queued' and ${visibleNotice}
        order by n.created_at limit 1 for update of n skip locked
      )
      update matchmaker_requests.notices n set state='claimed' from next_notice q where n.id=q.id
       returning n.id,q.member_id`,[audience]))[0] ?? null,
    canDeliver: (id, member) => result(
      `select exists(select 1 from matchmaker_requests.notices n ${noticeJoins}
       where n.id=$2::uuid and p.member_id=$3 and n.state='claimed' and ${visibleNotice}) as result`,
      [audience,id,member]),
    finishNotice: (id, delivered) => rows(
      "update matchmaker_requests.notices set state=$2 where id=$1::uuid and state='claimed'",
      [id,delivered?"sent":"unavailable"]),
    cleanup: () => rows("select matchmaker_requests.cleanup()"),
    memberLeft: id => {
      if(typeof id!=="string"||!discordId.test(id))throw Error("Invalid member");
      return rows("select matchmaker_requests.member_left($1)",[id]);
    },
    trackedMembers: async () => (await rows(
      `select member_id from matchmaker_requests.preferences
       union select blocker from matchmaker_requests.blocks
       union select blocked from matchmaker_requests.blocks
       union select sender from matchmaker_requests.requests
       union select recipient from matchmaker_requests.requests
       union select sender from matchmaker_requests.drafts
       union select sender from matchmaker_requests.send_events
       union select owner_discord_id from matchmaker_internal.squad_listings
        where status='active' and expires_at>clock_timestamp() and owner_discord_id=any($1::text[])`,
      [audience])).map(r=>r.member_id)
  });
}
