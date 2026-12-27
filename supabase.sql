-- Швиль: сервер комнат. Выполнить целиком в Supabase -> SQL Editor -> Run.
-- Повторный запуск безопасен: данные комнат сохраняются.
--
-- Таблицы закрыты для клиентов. Доступ только через функции shvil_*.
-- Сервер не знает правил игры: он хранит журнал, ставит время и место игрока
-- по секретному ключу и создаёт зерно случайности в момент записи хода.

create table if not exists public.shvil_rooms (
  code       text primary key,
  started    boolean not null default false,
  created_at timestamptz not null default now(),
  touched_at timestamptz not null default now()
);

create table if not exists public.shvil_players (
  code  text not null references public.shvil_rooms on delete cascade,
  seat  int  not null check (seat between 0 and 5),
  name  text not null,
  token text not null unique,
  primary key (code, seat)
);

create table if not exists public.shvil_events (
  code   text not null references public.shvil_rooms on delete cascade,
  idx    int  not null,
  seat   int  not null,
  action jsonb not null,
  seed   text not null,
  at     timestamptz not null default clock_timestamp(),
  primary key (code, idx)
);

-- Раньше мест было четыре, с дополнением их шесть.
alter table public.shvil_players drop constraint if exists shvil_players_seat_check;
alter table public.shvil_players add constraint shvil_players_seat_check check (seat between 0 and 5);

-- Кто сейчас в игре: когда страница игрока последний раз спрашивала новости.
alter table public.shvil_players add column if not exists seen timestamptz default now();

-- Уведомления о ходе. told: о каком событии уже позвали, чтобы не звать дважды.
alter table public.shvil_rooms add column if not exists told int not null default -1;
create table if not exists public.shvil_push (
  code     text  not null,
  seat     int   not null,
  endpoint text  not null,
  keys     jsonb not null,
  primary key (code, endpoint),
  foreign key (code, seat) references public.shvil_players on delete cascade
);
-- Пара ключей, которой сервер подписывает уведомления. Создаёт её функция shvil-push при первом запуске.
create table if not exists public.shvil_keys (
  one  boolean primary key default true check (one),
  pub  text  not null,
  priv jsonb not null
);

-- за столом: какую пару сейчас держит ходящий и последняя готовая фраза игрока (номер из texts.js, не текст)
alter table public.shvil_players add column if not exists pick jsonb;
alter table public.shvil_players add column if not exists say int;
alter table public.shvil_players add column if not exists said timestamptz;
alter table public.shvil_rooms add column if not exists nudged timestamptz; -- когда последний раз торопили уведомлением

alter table public.shvil_rooms   enable row level security;
alter table public.shvil_players enable row level security;
alter table public.shvil_events  enable row level security;
alter table public.shvil_push    enable row level security;
alter table public.shvil_keys    enable row level security;
revoke all on public.shvil_rooms, public.shvil_players, public.shvil_events,
  public.shvil_push, public.shvil_keys from anon, authenticated;

-- Внутренние помощники ---------------------------------------------------------

create or replace function public.shvil_secret() returns text
language sql volatile set search_path = '' as
$$ select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') $$;

create or replace function public.shvil_name(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare n text := left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 16);
begin
  if n = '' then raise exception 'name'; end if;
  return n;
end $$;

create or replace function public.shvil_seat(p_code text, p_token text) returns int
language plpgsql stable security definer set search_path = '' as $$
declare s int;
begin
  select seat into s from public.shvil_players where code = p_code and token = p_token;
  if s is null then raise exception 'token'; end if;
  return s;
end $$;

-- Функции для страницы ---------------------------------------------------------

create or replace function public.shvil_create(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text; t text := public.shvil_secret(); hex text; n text := public.shvil_name(p_name);
begin
  delete from public.shvil_rooms where touched_at < now() - interval '60 days';
  loop
    hex := public.shvil_secret();
    c := '';
    for i in 0..4 loop
      c := c || substr(abc, 1 + (('x' || substr(hex, 1 + i * 4, 4))::bit(16)::int % length(abc)), 1);
    end loop;
    insert into public.shvil_rooms (code) values (c) on conflict do nothing;
    exit when found;
  end loop;
  insert into public.shvil_players (code, seat, name, token) values (c, 0, n, t);
  return jsonb_build_object('code', c, 'seat', 0, 'token', t);
end $$;

create or replace function public.shvil_join(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.shvil_rooms; s int; t text := public.shvil_secret(); n text := public.shvil_name(p_name);
begin
  select * into r from public.shvil_rooms where code = upper(p_code) for update;
  if r.code is null then raise exception 'room'; end if;
  if r.started then raise exception 'started'; end if;
  select count(*) into s from public.shvil_players where code = r.code;
  if s > 5 then raise exception 'full'; end if;
  insert into public.shvil_players (code, seat, name, token) values (r.code, s, n, t);
  update public.shvil_rooms set touched_at = now() where code = r.code;
  return jsonb_build_object('code', r.code, 'seat', s, 'token', t);
end $$;

-- Состояние комнаты и новые события начиная с p_since.
-- p_token отмечает, что игрок здесь. p_here = false: он ушёл со страницы.
-- seen: сколько секунд назад каждый был на странице. push: открытый ключ уведомлений, если они настроены.
drop function if exists public.shvil_get(text, int);
create or replace function public.shvil_get(p_code text, p_since int, p_token text default null, p_here boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is not null then -- не чаще раза в пять секунд, чтобы не писать в базу впустую
    update public.shvil_players set seen = case when p_here then now() else now() - interval '20 seconds' end
      where code = upper(p_code) and token = p_token and (not p_here or seen is null or seen < now() - interval '5 seconds');
  end if;
  return (select jsonb_build_object(
    'code', r.code, 'started', r.started,
    'now', floor(extract(epoch from clock_timestamp()) * 1000),
    'players', (select coalesce(jsonb_agg(p.name order by p.seat), '[]') from public.shvil_players p where p.code = r.code),
    'seen', (select coalesce(jsonb_agg(floor(extract(epoch from now() - p.seen)) order by p.seat), '[]') from public.shvil_players p where p.code = r.code),
    'push', (select k.pub from public.shvil_keys k),
    'says', (select coalesce(jsonb_agg(jsonb_build_object('seat', p.seat, 'say', p.say, 'at', floor(extract(epoch from p.said) * 1000)) order by p.said), '[]')
      from public.shvil_players p where p.code = r.code and p.said > now() - interval '90 seconds'),
    'picks', (select coalesce(jsonb_agg(p.pick || jsonb_build_object('seat', p.seat)), '[]') -- выбор действует, пока никто не сходил
      from public.shvil_players p where p.code = r.code and (p.pick ->> 'idx')::int = (select count(*) from public.shvil_events e where e.code = r.code)),
    'events', (select coalesce(jsonb_agg(jsonb_build_object(
        'idx', e.idx, 'seat', e.seat, 'action', e.action, 'seed', e.seed,
        'at', floor(extract(epoch from e.at) * 1000)) order by e.idx), '[]')
      from public.shvil_events e where e.code = r.code and e.idx >= coalesce(p_since, 0)))
  from public.shvil_rooms r where r.code = upper(p_code));
end $$;

-- Записать действие. p_idx — номер, который ожидает клиент: если журнал ушёл вперёд, будет conflict.
create or replace function public.shvil_act(p_code text, p_token text, p_idx int, p_action jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s int := public.shvil_seat(p_code, p_token); n int; e public.shvil_events; a jsonb := p_action; players int;
begin
  if a is null or jsonb_typeof(a) <> 'object' or length(a::text) > 500 then raise exception 'action'; end if;
  perform 1 from public.shvil_rooms where code = p_code for update;
  select count(*) into n from public.shvil_events where code = p_code;
  if n <> p_idx then raise exception 'conflict'; end if;
  if n >= 5000 then raise exception 'limit'; end if;
  if a ->> 't' = 'start' then
    if s <> 0 then raise exception 'host'; end if;
    select count(*) into players from public.shvil_players where code = p_code;
    a := a || jsonb_build_object('players', players); -- число игроков определяет сервер
    if players < 2 then raise exception 'alone'; end if;
  elsif n = 0 then raise exception 'action';
  end if;
  insert into public.shvil_events (code, idx, seat, action, seed)
    values (p_code, n, s, a, public.shvil_secret()) returning * into e;
  update public.shvil_rooms set started = true, touched_at = now() where code = p_code;
  return jsonb_build_object('idx', e.idx, 'seat', e.seat, 'action', e.action, 'seed', e.seed,
    'at', floor(extract(epoch from e.at) * 1000));
end $$;

-- Закрыть комнату: может только её создатель, вместе с ней удаляются игроки и ходы.
-- Временный выбор: пара подсвечивается у остальных, в журнал партии не попадает. Без номеров снимает подсветку.
create or replace function public.shvil_pick(p_code text, p_token text, p_idx int, p_tile int default null, p_chip int default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s int := public.shvil_seat(p_code, p_token);
begin
  if p_idx is null or p_tile not between 0 and 9 or p_chip not between 0 and 9 then raise exception 'action'; end if;
  update public.shvil_players set seen = now(), pick = case when p_tile is null and p_chip is null then null
      else jsonb_build_object('idx', p_idx, 'tile', p_tile, 'chip', p_chip) end
    where code = p_code and seat = s;
  return true;
end $$;

-- Готовая фраза: номер строки, плюс 100 × (место + 1), если сказано кому-то одному. Хранится только последняя, не чаще раза в три секунды.
create or replace function public.shvil_say(p_code text, p_token text, p_say int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s int := public.shvil_seat(p_code, p_token);
begin
  if p_say is null or p_say not between 0 and 699 then raise exception 'action'; end if;
  update public.shvil_players set seen = now(), say = p_say, said = clock_timestamp()
    where code = p_code and seat = s and (said is null or said < clock_timestamp() - interval '3 seconds');
  return found;
end $$;

create or replace function public.shvil_close(p_code text, p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if public.shvil_seat(p_code, p_token) <> 0 then raise exception 'host'; end if;
  delete from public.shvil_rooms where code = p_code;
  return true;
end $$;

-- Уведомления ------------------------------------------------------------------

-- Подписать устройство игрока на уведомления этой комнаты или отписать (p_on = false).
-- Адреса принимаются только от служб уведомлений браузеров: сервер потом сам на них обращается.
create or replace function public.shvil_bell(p_code text, p_token text, p_sub jsonb, p_on boolean default true) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s int := public.shvil_seat(p_code, p_token); url text := p_sub ->> 'endpoint';
begin
  if not p_on then
    delete from public.shvil_push where code = p_code and seat = s and endpoint = url;
    return false;
  end if;
  if url is null or length(url) > 1000 or length(p_sub::text) > 2000
    or url !~ '^https://((fcm|android)\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))/'
    or coalesce(p_sub #>> '{keys,p256dh}', '') !~ '^[A-Za-z0-9_-]{80,100}$'
    or coalesce(p_sub #>> '{keys,auth}', '') !~ '^[A-Za-z0-9_-]{20,40}$' then raise exception 'action'; end if;
  insert into public.shvil_push (code, seat, endpoint, keys)
    values (p_code, s, url, jsonb_build_object('p256dh', p_sub #>> '{keys,p256dh}', 'auth', p_sub #>> '{keys,auth}'))
    on conflict (code, endpoint) do update set seat = excluded.seat, keys = excluded.keys;
  -- не больше пяти устройств на игрока
  delete from public.shvil_push where code = p_code and seat = s and endpoint <> url and endpoint not in (
    select endpoint from public.shvil_push where code = p_code and seat = s and endpoint <> url limit 4);
  return true;
end $$;

-- Дальше три функции только для серверной части shvil-push. Страница вызвать их не может.

-- Ключи подписи: вернуть готовые или сохранить предложенные.
create or replace function public.shvil_push_keys(p_pub text default null, p_priv jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_pub is not null and p_priv is not null then
    insert into public.shvil_keys (pub, priv) values (p_pub, p_priv) on conflict do nothing;
  end if;
  return (select jsonb_build_object('pub', k.pub, 'priv', k.priv) from public.shvil_keys k);
end $$;

-- Кого позвать после хода номер p_idx. Пусто, если уже звали или игрок и так смотрит на стол.
drop function if exists public.shvil_push_take(text, text, int, int);
create or replace function public.shvil_push_take(p_code text, p_token text, p_seat int, p_idx int, p_nudge boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s int := public.shvil_seat(p_code, p_token); here boolean;
begin
  if p_seat = s or p_idx is distinct from (select max(idx) from public.shvil_events where code = p_code) then return null; end if;
  select seen > now() - interval '12 seconds' into here from public.shvil_players where code = p_code and seat = p_seat;
  if p_nudge then -- «Давай ходи»: тому, кто за столом, хватит фразы, остальным не чаще раза в три минуты на комнату
    if here then return jsonb_build_object('skip', 'here'); end if;
    update public.shvil_rooms set nudged = now() where code = p_code and (nudged is null or nudged < now() - interval '3 minutes');
    if not found then return jsonb_build_object('skip', 'soon'); end if;
  else
    update public.shvil_rooms set told = p_idx where code = p_code and told < p_idx;
    if not found or here then return null; end if;
  end if;
  return jsonb_build_object('from', (select name from public.shvil_players where code = p_code and seat = s),
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', endpoint, 'keys', keys)), '[]')
      from public.shvil_push where code = p_code and seat = p_seat));
end $$;

create or replace function public.shvil_push_drop(p_endpoint text) returns void
language sql security definer set search_path = '' as
$$ delete from public.shvil_push where endpoint = p_endpoint $$;

-- Права: снаружи доступны ровно семь функций. shvil_seat отвечает только на верный секретный ключ.
revoke execute on function public.shvil_secret(), public.shvil_name(text), public.shvil_seat(text, text),
  public.shvil_create(text), public.shvil_join(text, text), public.shvil_get(text, int, text, boolean),
  public.shvil_act(text, text, int, jsonb), public.shvil_close(text, text), public.shvil_bell(text, text, jsonb, boolean),
  public.shvil_pick(text, text, int, int, int), public.shvil_say(text, text, int),
  public.shvil_push_keys(text, jsonb), public.shvil_push_take(text, text, int, int, boolean), public.shvil_push_drop(text)
  from public, anon, authenticated;
grant execute on function public.shvil_create(text), public.shvil_join(text, text),
  public.shvil_get(text, int, text, boolean), public.shvil_act(text, text, int, jsonb),
  public.shvil_seat(text, text), public.shvil_close(text, text), public.shvil_bell(text, text, jsonb, boolean),
  public.shvil_pick(text, text, int, int, int), public.shvil_say(text, text, int) to anon, authenticated;
grant execute on function public.shvil_push_keys(text, jsonb), public.shvil_push_take(text, text, int, int, boolean),
  public.shvil_push_drop(text) to service_role;

notify pgrst, 'reload schema';
