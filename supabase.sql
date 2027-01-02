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

-- Чат за столом. Переписка не хранится: сообщение живёт сутки, в комнате не больше сорока последних.
create table if not exists public.shvil_chat (
  id   bigint generated always as identity primary key,
  code text not null references public.shvil_rooms on delete cascade,
  seat int  not null,
  body text not null,
  key  text,
  at   timestamptz not null default clock_timestamp()
);
create index if not exists shvil_chat_room on public.shvil_chat (code, id);
create index if not exists shvil_chat_at on public.shvil_chat (at);
alter table public.shvil_chat enable row level security;
revoke all on public.shvil_chat from anon, authenticated;

-- Связанные устройства одного человека: общий список партий, соло и имя.
-- У каждого устройства свой секретный ключ, в базе лежит только его отпечаток.
create table if not exists public.shvil_me (
  id         uuid primary key default gen_random_uuid(),
  name       text,
  solo       jsonb,
  rev        int not null default 0, -- растёт с каждой записью соло: по нему устройство узнаёт, что его копия отстала
  touched_at timestamptz not null default now()
);
create table if not exists public.shvil_devices (
  id    int  generated always as identity primary key,
  key   text not null unique,
  me    uuid not null references public.shvil_me on delete cascade,
  label text not null default '',
  seen  timestamptz not null default now()
);
create index if not exists shvil_devices_me on public.shvil_devices (me);
create table if not exists public.shvil_mine (
  me   uuid not null references public.shvil_me on delete cascade,
  code text not null,
  seat int  not null,
  at   timestamptz not null default now(), -- когда открывали в последний раз
  primary key (me, code),
  foreign key (code, seat) references public.shvil_players on delete cascade
);
create index if not exists shvil_mine_seat on public.shvil_mine (code, seat);
-- Одноразовый код, который второе устройство снимает камерой или вписывает.
create table if not exists public.shvil_pairs (
  code   text primary key,
  device int  not null unique references public.shvil_devices on delete cascade,
  until  timestamptz not null
);

alter table public.shvil_me      enable row level security;
alter table public.shvil_devices enable row level security;
alter table public.shvil_mine    enable row level security;
alter table public.shvil_pairs   enable row level security;
revoke all on public.shvil_me, public.shvil_devices, public.shvil_mine, public.shvil_pairs from anon, authenticated;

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
drop function if exists public.shvil_get(text, int, text, boolean);
create or replace function public.shvil_get(p_code text, p_since int, p_token text default null, p_here boolean default true, p_chat bigint default 0) returns jsonb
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
    -- чат только тем, кто за столом; p_chat: последнее сообщение, которое у страницы уже есть
    'chat', case when exists (select 1 from public.shvil_players p where p.code = r.code and p.token = p_token) then (
      select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'seat', c.seat, 'text', c.body, 'at', floor(extract(epoch from c.at) * 1000)) order by c.id), '[]')
        from public.shvil_chat c where c.code = r.code and c.id > coalesce(p_chat, 0) and c.at > now() - interval '1 day') end,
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

-- Сообщение в чат. Не больше шести за десять секунд от одного игрока. Старое тут же и убираем.
-- p_key придумывает страница: если ответ потерялся и то же сообщение пришло снова, второго не появится.
create or replace function public.shvil_chat_send(p_code text, p_token text, p_text text, p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s int := public.shvil_seat(p_code, p_token); t text := btrim(regexp_replace(coalesce(p_text, ''), '[[:cntrl:][:space:]]+', ' ', 'g')); m public.shvil_chat;
begin
  if t = '' or length(t) > 300 or coalesce(p_key, '') !~ '^[0-9a-f-]{8,40}$' then raise exception 'action'; end if;
  perform 1 from public.shvil_rooms where code = p_code for update;
  select * into m from public.shvil_chat where code = p_code and seat = s and key = p_key;
  if found then return jsonb_build_object('id', m.id, 'at', floor(extract(epoch from m.at) * 1000)); end if;
  if (select count(*) from public.shvil_chat where code = p_code and seat = s and at > clock_timestamp() - interval '10 seconds') >= 6 then raise exception 'soon'; end if;
  insert into public.shvil_chat (code, seat, body, key) values (p_code, s, t, p_key) returning * into m;
  delete from public.shvil_chat where at < now() - interval '1 day'
    or (code = p_code and id <= (select c.id from public.shvil_chat c where c.code = p_code order by c.id desc offset 40 limit 1));
  update public.shvil_players set seen = now() where code = p_code and seat = s;
  return jsonb_build_object('id', m.id, 'at', floor(extract(epoch from m.at) * 1000));
end $$;

create or replace function public.shvil_close(p_code text, p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if public.shvil_seat(p_code, p_token) <> 0 then raise exception 'host'; end if;
  delete from public.shvil_rooms where code = p_code;
  return true;
end $$;

-- Связанные устройства ---------------------------------------------------------

create or replace function public.shvil_print(p_key text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then raise exception 'action'; end if;
  return encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
end $$;

-- Показать код для второго устройства. Код один на устройство, живёт десять минут.
create or replace function public.shvil_me_pair(p_key text, p_label text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  abc constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  k text := public.shvil_print(p_key); d public.shvil_devices; m uuid; hex text; c text;
begin
  delete from public.shvil_pairs where until < now();
  delete from public.shvil_me x where x.touched_at < now() - interval '180 days'
    or (x.touched_at < now() - interval '1 day' and (select count(*) from public.shvil_devices y where y.me = x.id) < 2); -- код показали, но никто не связался
  select * into d from public.shvil_devices where key = k;
  if d.id is null then
    insert into public.shvil_me default values returning id into m;
    insert into public.shvil_devices (key, me, label) values (k, m, left(coalesce(p_label, ''), 40)) returning * into d;
  end if;
  delete from public.shvil_pairs where device = d.id;
  loop
    hex := public.shvil_secret();
    c := '';
    for i in 0..7 loop
      c := c || substr(abc, 1 + (('x' || substr(hex, 1 + i * 4, 4))::bit(16)::int % length(abc)), 1);
    end loop;
    insert into public.shvil_pairs (code, device, until) values (c, d.id, now() + interval '10 minutes') on conflict (code) do nothing;
    exit when found;
  end loop;
  return jsonb_build_object('code', c, 'left', 600);
end $$;

-- Чей это код: показать человеку, прежде чем он согласится. same: устройства уже связаны.
create or replace function public.shvil_me_peek(p_code text, p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k text := public.shvil_print(p_key); r jsonb;
begin
  select jsonb_build_object('label', d.label, 'name', m.name, 'self', d.key = k,
      'same', exists (select 1 from public.shvil_devices x where x.key = k and x.me = d.me))
    into r from public.shvil_pairs p join public.shvil_devices d on d.id = p.device join public.shvil_me m on m.id = d.me
    where p.code = upper(p_code) and p.until > now();
  if r is null then raise exception 'pair'; end if;
  return r;
end $$;

-- Присоединить это устройство к тому, которое показало код. Если у каждого уже была своя связка, они сливаются.
create or replace function public.shvil_me_join(p_code text, p_key text, p_label text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare k text := public.shvil_print(p_key); m uuid; was uuid;
begin
  delete from public.shvil_pairs p using public.shvil_devices d
    where p.code = upper(p_code) and p.until > now() and d.id = p.device returning d.me into m;
  if m is null then raise exception 'pair'; end if;
  perform 1 from public.shvil_me where id = m for update;
  select me into was from public.shvil_devices where key = k;
  if was is null then
    insert into public.shvil_devices (key, me, label) values (k, m, left(coalesce(p_label, ''), 40));
  elsif was <> m then
    insert into public.shvil_mine (me, code, seat, at) select m, code, seat, at from public.shvil_mine where me = was on conflict do nothing;
    update public.shvil_me t set name = coalesce(t.name, w.name), solo = coalesce(t.solo, w.solo), rev = greatest(t.rev, w.rev) + 1
      from public.shvil_me w where t.id = m and w.id = was;
    update public.shvil_devices set me = m where me = was;
    delete from public.shvil_me where id = was;
  end if;
  if (select count(*) from public.shvil_devices where me = m) > 10 then raise exception 'many'; end if;
  update public.shvil_me set touched_at = now() where id = m;
  return true;
end $$;

-- Обмен: отдать новое со своего устройства, получить общее. Пусто: это устройство отвязали.
-- p_me: какую связку устройство видело в прошлый раз. p_rooms: [{code, token, ts}], p_gone: коды убранных из списка.
-- Соло пишется, только если устройство видело последнюю запись: связка та же и p_rev совпал.
create or replace function public.shvil_me_sync(p_key text, p_me text default null, p_rooms jsonb default null, p_gone jsonb default null,
  p_name text default null, p_rev int default -1, p_solo jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text := public.shvil_print(p_key); d public.shvil_devices; m public.shvil_me; r jsonb; took boolean := false;
begin
  select * into d from public.shvil_devices where key = k;
  if d.id is null then return null; end if;
  if d.seen < now() - interval '1 minute' then update public.shvil_devices set seen = now() where id = d.id; end if;
  if jsonb_typeof(p_gone) = 'array' then
    delete from public.shvil_mine where me = d.me and code in (select jsonb_array_elements_text(p_gone));
  end if;
  if jsonb_typeof(p_rooms) = 'array' then
    for r in select value from jsonb_array_elements(p_rooms) limit 40 loop -- чужую комнату не добавить: нужен секретный ключ места
      insert into public.shvil_mine as x (me, code, seat, at)
        select d.me, p.code, p.seat, least(now(), to_timestamp((r ->> 'ts')::numeric / 1000)) from public.shvil_players p
          where p.code = r ->> 'code' and p.token = r ->> 'token'
        on conflict (me, code) do update set at = greatest(x.at, excluded.at) where x.seat = excluded.seat;
    end loop;
  end if;
  if p_name is not null then update public.shvil_me set name = public.shvil_name(p_name) where id = d.me; end if;
  if p_solo is not null then
    if jsonb_typeof(p_solo) <> 'array' or length(p_solo::text) > 100000 then raise exception 'action'; end if;
    update public.shvil_me set solo = p_solo, rev = rev + 1, touched_at = now() where id = d.me and id::text = p_me and rev = p_rev;
    took := found;
  end if;
  update public.shvil_me set touched_at = now() where id = d.me and touched_at < now() - interval '1 hour';
  select * into m from public.shvil_me where id = d.me;
  return jsonb_build_object('id', m.id, 'name', m.name, 'rev', m.rev, 'took', took,
    'solo', case when not took and m.rev <> p_rev then m.solo end,
    'rooms', (select coalesce(jsonb_agg(x.j order by x.at desc), '[]') from (
      select n.at, jsonb_build_object('code', n.code, 'seat', n.seat, 'token', p.token, 'ts', floor(extract(epoch from n.at) * 1000), 'started', q.started,
          'names', (select jsonb_agg(a.name order by a.seat) from public.shvil_players a where a.code = n.code)) j
        from public.shvil_mine n join public.shvil_players p on p.code = n.code and p.seat = n.seat join public.shvil_rooms q on q.code = n.code
        where n.me = d.me order by n.at desc limit 16) x),
    'devices', (select jsonb_agg(jsonb_build_object('id', a.id, 'label', a.label, 'self', a.id = d.id, 'ago', floor(extract(epoch from now() - a.seen))) order by a.id)
      from public.shvil_devices a where a.me = d.me));
end $$;

-- Отвязать это устройство или другое из той же связки.
create or replace function public.shvil_me_leave(p_key text, p_id int default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare k text := public.shvil_print(p_key); m uuid;
begin
  select me into m from public.shvil_devices where key = k;
  if m is null then return false; end if;
  delete from public.shvil_devices where me = m and case when p_id is null then key = k else id = p_id end;
  delete from public.shvil_me where id = m and not exists (select 1 from public.shvil_devices where me = m);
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

-- Права: снаружи доступны только функции из второго списка. shvil_seat отвечает только на верный секретный ключ.
revoke execute on function public.shvil_secret(), public.shvil_name(text), public.shvil_seat(text, text),
  public.shvil_create(text), public.shvil_join(text, text), public.shvil_get(text, int, text, boolean, bigint), public.shvil_chat_send(text, text, text, text),
  public.shvil_act(text, text, int, jsonb), public.shvil_close(text, text), public.shvil_bell(text, text, jsonb, boolean),
  public.shvil_pick(text, text, int, int, int), public.shvil_say(text, text, int),
  public.shvil_print(text), public.shvil_me_pair(text, text), public.shvil_me_peek(text, text), public.shvil_me_join(text, text, text),
  public.shvil_me_sync(text, text, jsonb, jsonb, text, int, jsonb), public.shvil_me_leave(text, int),
  public.shvil_push_keys(text, jsonb), public.shvil_push_take(text, text, int, int, boolean), public.shvil_push_drop(text)
  from public, anon, authenticated;
grant execute on function public.shvil_create(text), public.shvil_join(text, text),
  public.shvil_get(text, int, text, boolean, bigint), public.shvil_chat_send(text, text, text, text), public.shvil_act(text, text, int, jsonb),
  public.shvil_seat(text, text), public.shvil_close(text, text), public.shvil_bell(text, text, jsonb, boolean),
  public.shvil_pick(text, text, int, int, int), public.shvil_say(text, text, int),
  public.shvil_me_pair(text, text), public.shvil_me_peek(text, text), public.shvil_me_join(text, text, text),
  public.shvil_me_sync(text, text, jsonb, jsonb, text, int, jsonb), public.shvil_me_leave(text, int) to anon, authenticated;
grant execute on function public.shvil_push_keys(text, jsonb), public.shvil_push_take(text, text, int, int, boolean),
  public.shvil_push_drop(text) to service_role;

notify pgrst, 'reload schema';
