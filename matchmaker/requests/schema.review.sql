\set ON_ERROR_STOP on
-- Phase 3 review SQL. Use only with the disposable test database.
begin;
do $$ begin
  if current_database() <> 'matchmaker_test' then
    raise exception 'Request to Squad Up requires a disposable test database';
  end if;
end $$;

create schema matchmaker_requests;
revoke all on schema matchmaker_requests from public, anon, authenticated;
alter table matchmaker_internal.squad_listings
 add column request_reference uuid not null default gen_random_uuid() unique;

create domain matchmaker_requests.discord_id as text
 check (value ~ '^[0-9]{15,22}$');

create table matchmaker_requests.preferences (
 member_id matchmaker_requests.discord_id primary key,
 incoming_paused boolean not null default false,
 dm_opt_in boolean not null default false
);
create table matchmaker_requests.blocks (
 id uuid primary key default gen_random_uuid(),
 blocker matchmaker_requests.discord_id not null,
 blocked matchmaker_requests.discord_id not null,
 unique (blocker, blocked),
 check (blocker <> blocked)
);
create table matchmaker_requests.drafts (
 id uuid primary key default gen_random_uuid(),
 sender matchmaker_requests.discord_id not null,
 sender_username text not null check (sender_username ~ '^[a-zA-Z0-9_.]{2,32}$'),
 listing_reference uuid not null,
 duration_hours smallint not null check (duration_hours in (2,24,36)),
 preset smallint not null check (preset between 0 and 6),
 expires_at timestamptz not null default (clock_timestamp() + interval '10 minutes')
);
create table matchmaker_requests.requests (
 id uuid primary key default gen_random_uuid(),
 sender matchmaker_requests.discord_id not null,
 recipient matchmaker_requests.discord_id not null,
 sender_username text not null check (sender_username ~ '^[a-zA-Z0-9_.]{2,32}$'),
 recipient_username text check (recipient_username ~ '^[a-zA-Z0-9_.]{2,32}$'),
 listing_reference uuid not null,
 -- No cascading listing reference: an accepted connection can outlive its listing.
 game text not null check (char_length(game) between 1 and 55),
 platform text not null,
 preset smallint not null check (preset between 0 and 6),
 status text not null default 'pending'
  check (status in ('pending','accepted','declined','withdrawn','expired')),
 created_at timestamptz not null,
 expires_at timestamptz not null,
 resolved_at timestamptz,
 check (sender <> recipient),
 check (expires_at > created_at),
 check ((status = 'pending') = (resolved_at is null)),
 check ((status = 'accepted') = (recipient_username is not null))
);
create unique index one_pending_per_pair on matchmaker_requests.requests(least(sender,recipient),greatest(sender,recipient))
 where status = 'pending';
create index request_listing on matchmaker_requests.requests(listing_reference) where status = 'pending';
create index request_recipient on matchmaker_requests.requests(recipient,created_at);
create index request_retention on matchmaker_requests.requests(resolved_at);
create table matchmaker_requests.send_events (
 request_id uuid primary key,
 sender matchmaker_requests.discord_id not null,
 created_at timestamptz not null
);
create index request_daily_count on matchmaker_requests.send_events(sender,created_at);
create index request_daily_retention on matchmaker_requests.send_events(created_at);
create table matchmaker_requests.notices (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references matchmaker_requests.requests(id) on delete cascade,
 kind text not null check (kind in ('incoming','outcome')),
 state text not null default 'queued' check (state in ('queued','claimed','sent','unavailable')),
 created_at timestamptz not null default clock_timestamp(),
 unique(request_id,kind)
);
alter table matchmaker_requests.preferences enable row level security;
alter table matchmaker_requests.blocks enable row level security;
alter table matchmaker_requests.drafts enable row level security;
alter table matchmaker_requests.requests enable row level security;
alter table matchmaker_requests.send_events enable row level security;
alter table matchmaker_requests.notices enable row level security;

-- The first release is limited. Serialize request writes across sessions so
-- the quota, block, pause, duplicate and decision checks cannot race.
create function matchmaker_requests.lock_writes() returns void
 language sql security invoker set search_path = '' as $$
 select pg_advisory_xact_lock(727145,3)
$$;

create function matchmaker_requests.is_blocked(p_one text,p_two text) returns boolean
 language sql stable security invoker set search_path = '' as $$
 select exists (
  select from matchmaker_requests.blocks b where
   (b.blocker=p_one and b.blocked=p_two) or (b.blocker=p_two and b.blocked=p_one)
 )
$$;

create function matchmaker_requests.listing_ended() returns trigger
 language plpgsql security invoker set search_path = '' as $$
begin
 if old.status = 'active' and (tg_op = 'DELETE' or new.status <> 'active') then
  update matchmaker_requests.requests
  set status='expired',
      resolved_at=least(expires_at,coalesce(new.closed_at,old.closed_at,old.expires_at),clock_timestamp())
  where listing_reference=old.request_reference and status='pending';
 end if;
 return null;
end
$$;
create trigger requests_listing_ended after update of status or delete
 on matchmaker_internal.squad_listings for each row
 execute function matchmaker_requests.listing_ended();

create function matchmaker_requests.prepare_request(
 p_actor matchmaker_requests.discord_id, p_username text, p_listing uuid,
 p_duration smallint, p_preset smallint, p_audience text[]
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
 perform matchmaker_requests.lock_writes();
 if (p_actor=any(p_audience)) is not true then return null; end if;
 insert into matchmaker_requests.drafts(sender,sender_username,listing_reference,duration_hours,preset)
 select p_actor,p_username,l.request_reference,p_duration,p_preset
 from matchmaker_internal.squad_listings l
 where l.request_reference=p_listing and l.owner_discord_id<>p_actor
  and l.owner_discord_id=any(p_audience) and l.status='active' and l.expires_at>clock_timestamp()
  and not matchmaker_requests.is_blocked(p_actor,l.owner_discord_id)
  and not exists(select 1 from matchmaker_requests.preferences p
    where p.member_id=l.owner_discord_id and p.incoming_paused)
 returning id into v_id;
 return v_id;
end
$$;

-- One read-only decision for the form and the locked send path. Only report
-- history visible in the caller's own outgoing inbox. Other denials stay
-- indistinguishable, including member settings and incoming requests.
create function matchmaker_requests.request_gate(
 p_actor matchmaker_requests.discord_id,p_listing uuid,p_audience text[],p_now timestamptz
) returns text language sql stable security invoker set search_path = '' as $$
 with eligible as (
  select l.owner_discord_id as recipient
  from matchmaker_internal.squad_listings l
  where l.request_reference=p_listing and l.owner_discord_id<>p_actor
   and p_actor=any(p_audience) and l.owner_discord_id=any(p_audience)
   and l.status='active' and l.expires_at>p_now
   and not matchmaker_requests.is_blocked(p_actor,l.owner_discord_id)
   and not exists(select 1 from matchmaker_requests.preferences p
     where p.member_id=l.owner_discord_id and p.incoming_paused)
 )
 select coalesce((select case
  when exists(select from matchmaker_requests.requests r
    where r.sender=e.recipient and r.recipient=p_actor and r.status='pending' and r.expires_at>p_now)
   then 'unavailable'
  when exists(select from matchmaker_requests.requests r
    where r.sender=p_actor and r.recipient=e.recipient and r.status='pending' and r.expires_at>p_now)
   then 'duplicate'
  when exists(select from matchmaker_requests.requests r
    where r.sender=p_actor and r.recipient=e.recipient and r.status='declined'
     and r.resolved_at>p_now-interval '24 hours')
   then 'decline_cooldown'
  when exists(select from matchmaker_requests.requests r
    where r.sender=p_actor and r.recipient=e.recipient
     and ((r.status='expired' and r.resolved_at>p_now-interval '12 hours')
       or (r.status='pending' and r.expires_at<=p_now and r.expires_at>p_now-interval '12 hours')))
   then 'expiry_cooldown'
  when (select count(*) from matchmaker_requests.send_events
    where sender=p_actor and created_at>p_now-interval '24 hours')>=5
   then 'limit'
  else 'ready' end from eligible e),'unavailable');
$$;

create function matchmaker_requests.send_request(
 p_actor matchmaker_requests.discord_id,p_draft uuid,p_audience text[]
) returns text language plpgsql security invoker set search_path = '' as $$
declare v_draft matchmaker_requests.drafts%rowtype;
 v_listing matchmaker_internal.squad_listings%rowtype;
 v_id uuid;
 v_now timestamptz;
 v_gate text;
begin
 perform matchmaker_requests.lock_writes();
 if (p_actor=any(p_audience)) is not true then return 'unavailable'; end if;
 select * into v_draft from matchmaker_requests.drafts where id=p_draft and sender=p_actor for update;
 if not found then return 'unavailable'; end if;
 select * into v_listing from matchmaker_internal.squad_listings
  where request_reference=v_draft.listing_reference for update;
 v_now:=clock_timestamp();
 if not found or v_draft.expires_at<=v_now then return 'unavailable'; end if;
 v_gate:=matchmaker_requests.request_gate(p_actor,v_draft.listing_reference,p_audience,v_now);
 if v_gate='unavailable' then return v_gate; end if;

 -- Resolve stale pending rows before returning a cooldown or inserting a new request.
 update matchmaker_requests.requests set status='expired',resolved_at=expires_at
 where status='pending' and expires_at<=v_now
  and ((sender=p_actor and recipient=v_listing.owner_discord_id)
    or (recipient=p_actor and sender=v_listing.owner_discord_id));
 if v_gate<>'ready' then return v_gate; end if;

 insert into matchmaker_requests.requests
  (sender,recipient,sender_username,listing_reference,game,platform,preset,created_at,expires_at)
 values (p_actor,v_listing.owner_discord_id,v_draft.sender_username,v_listing.request_reference,
         v_listing.game,v_listing.platform,v_draft.preset,v_now,
         least(v_listing.expires_at,v_now+v_draft.duration_hours*interval '1 hour'))
 returning id into v_id;
 insert into matchmaker_requests.send_events values (v_id,p_actor,v_now);
 insert into matchmaker_requests.notices(request_id,kind)
 select v_id,'incoming' from matchmaker_requests.preferences
 where member_id=v_listing.owner_discord_id and dm_opt_in;
 delete from matchmaker_requests.drafts where id=p_draft;
 return 'sent';
end
$$;

create function matchmaker_requests.decide_request(
 p_actor matchmaker_requests.discord_id,p_id uuid,p_decision text,p_username text,p_audience text[]
) returns text language plpgsql security invoker set search_path = '' as $$
declare v_request matchmaker_requests.requests%rowtype;
 v_listing matchmaker_internal.squad_listings%rowtype;
 v_now timestamptz;
begin
 perform matchmaker_requests.lock_writes();
 if (p_actor=any(p_audience)) is not true then return 'unavailable'; end if;
 select * into v_request from matchmaker_requests.requests where id=p_id;
 if not found or v_request.status<>'pending'
  or (v_request.sender=any(p_audience)) is not true
  or (v_request.recipient=any(p_audience)) is not true
  or (case p_decision when 'withdrawn' then v_request.sender=p_actor
    when 'accepted' then v_request.recipient=p_actor when 'declined' then v_request.recipient=p_actor
    else false end) is not true
 then return 'unavailable'; end if;
 select * into v_listing from matchmaker_internal.squad_listings
  where request_reference=v_request.listing_reference for update;
 v_now:=clock_timestamp();
 if not found or v_listing.status<>'active' or v_listing.expires_at<=v_now or v_request.expires_at<=v_now
  or matchmaker_requests.is_blocked(v_request.sender,v_request.recipient)
 then return 'unavailable'; end if;
 if p_decision='accepted' and (p_username is null or p_username !~ '^[a-zA-Z0-9_.]{2,32}$')
 then return 'unavailable'; end if;
 update matchmaker_requests.requests set status=p_decision,resolved_at=v_now,
  recipient_username=case when p_decision='accepted' then p_username else null end
 where id=p_id and status='pending';
 if not found then return 'unavailable'; end if;
 if p_decision in ('accepted','declined') then
  insert into matchmaker_requests.notices(request_id,kind)
  select p_id,'outcome' from matchmaker_requests.preferences where member_id=v_request.sender and dm_opt_in;
 end if;
 return p_decision;
end
$$;

create function matchmaker_requests.set_block(
 p_actor matchmaker_requests.discord_id,p_other matchmaker_requests.discord_id,
 p_block boolean,p_audience text[]
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 perform matchmaker_requests.lock_writes();
 if p_actor is null or p_other is null or p_actor=p_other or p_block is null
  or (p_actor=any(p_audience)) is not true or (p_other=any(p_audience)) is not true
 then return false; end if;
 if p_block then
  insert into matchmaker_requests.blocks(blocker,blocked) values(p_actor,p_other)
  on conflict (blocker,blocked) do nothing;
  update matchmaker_requests.requests set status='withdrawn',resolved_at=clock_timestamp()
   where status='pending' and ((sender=p_actor and recipient=p_other) or (sender=p_other and recipient=p_actor));
 else
  delete from matchmaker_requests.blocks where blocker=p_actor and blocked=p_other;
 end if;
 return true;
end
$$;

create function matchmaker_requests.block_from_request(
 p_actor matchmaker_requests.discord_id,p_id uuid,p_audience text[]
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_other text;
begin
 perform matchmaker_requests.lock_writes();
 select case when sender=p_actor then recipient else sender end into v_other
 from matchmaker_requests.requests where id=p_id and p_actor in (sender,recipient)
  and (resolved_at is null or resolved_at+
    case when status='accepted' then interval '72 hours' else interval '24 hours' end > clock_timestamp());
 if not found then return false; end if;
 return matchmaker_requests.set_block(p_actor,v_other,true,p_audience);
end
$$;

create function matchmaker_requests.set_preferences(
 p_actor matchmaker_requests.discord_id,p_paused boolean,p_dm boolean,p_audience text[]
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 perform matchmaker_requests.lock_writes();
 if (p_actor=any(p_audience)) is not true then return false; end if;
 insert into matchmaker_requests.preferences(member_id,incoming_paused,dm_opt_in)
 values(p_actor,coalesce(p_paused,false),coalesce(p_dm,false))
 on conflict(member_id) do update set
   incoming_paused=coalesce(p_paused,matchmaker_requests.preferences.incoming_paused),
   dm_opt_in=coalesce(p_dm,matchmaker_requests.preferences.dm_opt_in);
 if p_dm is false then
  update matchmaker_requests.notices n set state='unavailable'
  from matchmaker_requests.requests r where n.request_id=r.id and n.state in ('queued','claimed')
   and case n.kind when 'incoming' then r.recipient=p_actor else r.sender=p_actor end;
 end if;
 return true;
end
$$;

create function matchmaker_requests.member_left(p_member matchmaker_requests.discord_id)
 returns void language plpgsql security invoker set search_path = '' as $$
begin
 perform matchmaker_requests.lock_writes();
 -- Use the existing lock order for listing changes. The private v24 code
 -- can continue to close listings independently.
 perform matchmaker_internal.close_my_listing(p_member);
 delete from matchmaker_requests.drafts d
 where d.sender=p_member or d.listing_reference in
  (select l.request_reference from matchmaker_internal.squad_listings l where l.owner_discord_id=p_member);
 delete from matchmaker_requests.requests where p_member in (sender,recipient);
 delete from matchmaker_requests.blocks where p_member in (blocker,blocked);
 delete from matchmaker_requests.preferences where member_id=p_member;
 delete from matchmaker_requests.send_events where sender=p_member;
end
$$;

create function matchmaker_requests.cleanup() returns void
 language plpgsql security invoker set search_path = '' as $$
declare v_now timestamptz:=clock_timestamp();
begin
 perform matchmaker_requests.lock_writes();
 update matchmaker_requests.requests set status='expired',resolved_at=expires_at
 where id in (select id from matchmaker_requests.requests where status='pending' and expires_at<=v_now
              order by expires_at limit 500);
 delete from matchmaker_requests.requests where id in
  (select id from matchmaker_requests.requests where resolved_at+
    case when status='accepted' then interval '72 hours' else interval '24 hours' end<=v_now
   order by resolved_at limit 500);
 delete from matchmaker_requests.drafts where id in
  (select id from matchmaker_requests.drafts where expires_at<=v_now order by expires_at limit 500);
 delete from matchmaker_requests.send_events where request_id in
  (select request_id from matchmaker_requests.send_events where created_at<=v_now-interval '24 hours'
   order by created_at limit 500);
 -- A claimed notification is never sent twice, even after a sender crash.
 delete from matchmaker_requests.notices where id in
  (select id from matchmaker_requests.notices where created_at<=v_now-interval '15 minutes'
   order by created_at limit 500);
end
$$;

revoke all on all tables in schema matchmaker_requests from public, anon, authenticated;
revoke all on all functions in schema matchmaker_requests from public, anon, authenticated;
grant usage on schema matchmaker_requests to service_role;
grant select,insert,update,delete on all tables in schema matchmaker_requests to service_role;
grant execute on all functions in schema matchmaker_requests to service_role;
commit;
