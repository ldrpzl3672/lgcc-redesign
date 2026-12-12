create table lgcc_private.message_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  owner_id uuid not null references public.people(id)
);
create table lgcc_private.message_group_members (
  group_id uuid not null references lgcc_private.message_groups(id) on delete cascade,
  person_id uuid not null references public.people(id),
  primary key(group_id,person_id)
);
create index message_group_member_lookup on lgcc_private.message_group_members(person_id,group_id);
create table lgcc_private.message_group_posts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references lgcc_private.message_groups(id) on delete cascade,
  author_id uuid not null references public.people(id),
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
create index message_group_recent_posts on lgcc_private.message_group_posts(group_id,created_at desc,id desc);
alter table lgcc_private.message_groups enable row level security;
alter table lgcc_private.message_group_members enable row level security;
alter table lgcc_private.message_group_posts enable row level security;
revoke all on lgcc_private.message_groups,lgcc_private.message_group_members,lgcc_private.message_group_posts from public,anon,authenticated;

create function public.member_group_messages(
  p_action text, p_group uuid default null, p_text text default null, p_person uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid;
  grp lgcc_private.message_groups;
  input text:=btrim(coalesce(p_text,''));
begin
  if auth.uid() is null or not lgcc_private.is_member() then
    raise exception 'An active membership is required.' using errcode='42501';
  end if;
  select id into strict me from public.people where user_id=auth.uid() and active and account_status='active';
  if p_action='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) order by lower(g.name),g.id)
      from lgcc_private.message_group_members m join lgcc_private.message_groups g on g.id=m.group_id
      where m.person_id=me), '[]'::jsonb);
  elsif p_action='create' then
    if length(input) not between 1 and 80 then raise exception 'Enter a group name up to 80 characters.'; end if;
    insert into lgcc_private.message_groups(name,owner_id) values(input,me) returning * into grp;
    insert into lgcc_private.message_group_members values(grp.id,me);
    return jsonb_build_object('id',grp.id,'name',grp.name);
  end if;

  select g.* into grp from lgcc_private.message_groups g
    join lgcc_private.message_group_members m on m.group_id=g.id and m.person_id=me
    where g.id=p_group for update of g;
  if not found then raise exception 'This private group is unavailable.' using errcode='42501'; end if;

  case p_action
    when 'read' then
      return jsonb_build_object('name',grp.name,'owner',grp.owner_id=me,
        'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',concat_ws(' ',p.first_name,p.last_name),'owner',p.id=grp.owner_id) order by p.first_name,p.last_name)
          from lgcc_private.message_group_members m join public.people p on p.id=m.person_id where m.group_id=grp.id),'[]'::jsonb),
        'posts',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at,x.id) from (
          select a.id,a.body,a.created_at,concat_ws(' ',p.first_name,p.last_name) as author
          from lgcc_private.message_group_posts a join public.people p on p.id=a.author_id
          where a.group_id=grp.id order by a.created_at desc,a.id desc limit 100
        ) x),'[]'::jsonb));
    when 'send' then
      if length(input) not between 1 and 2000 then raise exception 'Enter a message up to 2,000 characters.'; end if;
      insert into lgcc_private.message_group_posts(group_id,author_id,body) values(grp.id,me,input);
    when 'search' then
      if grp.owner_id<>me then raise exception 'Only the group owner can add people.' using errcode='42501'; end if;
      if length(input) not between 2 and 80 then return '[]'::jsonb; end if;
      return coalesce((select jsonb_agg(to_jsonb(x)) from (
        select p.id,concat_ws(' ',p.first_name,p.last_name) as name
        from public.people p join public.memberships h on h.id=p.membership_id and h.active
        where p.user_id is not null and p.active and p.account_status='active' and p.account_eligible
        and strpos(lower(concat_ws(' ',p.first_name,p.last_name)),lower(input))>0
        and not exists(select 1 from lgcc_private.message_group_members m where m.group_id=grp.id and m.person_id=p.id)
        order by p.last_name,p.first_name,p.id limit 8
      ) x),'[]'::jsonb);
    when 'add' then
      if grp.owner_id<>me then raise exception 'Only the group owner can add people.' using errcode='42501'; end if;
      if not exists(select 1 from public.people p join public.memberships h on h.id=p.membership_id and h.active
        where p.id=p_person and p.user_id is not null and p.active and p.account_status='active' and p.account_eligible) then
        raise exception 'Choose a member with an active account.';
      end if;
      insert into lgcc_private.message_group_members values(grp.id,p_person) on conflict do nothing;
    when 'remove' then
      if grp.owner_id<>me or p_person=me then raise exception 'Only the owner can remove another member.' using errcode='42501'; end if;
      delete from lgcc_private.message_group_members where group_id=grp.id and person_id=p_person;
    when 'leave' then
      if grp.owner_id=me then raise exception 'The group owner cannot leave.'; end if;
      delete from lgcc_private.message_group_members where group_id=grp.id and person_id=me;
    else raise exception 'Unknown group action.';
  end case;
  return '{}'::jsonb;
end;
$$;
revoke all on function public.member_group_messages(text,uuid,text,uuid) from public,anon;
grant execute on function public.member_group_messages(text,uuid,text,uuid) to authenticated;
