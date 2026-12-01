-- 才藝班第一階段：期別、停課／改期、收費設定
-- 只新增欄位和一張新表，不刪除任何現有資料。
-- 晨報、老師任務、行事曆都不會讀到這些欄位。
-- 用法：整份貼到 Supabase → SQL Editor → Run。重複執行不會出錯。

-- 1. 班級收費設定（每個班可以不同，例如邏輯高階 600）
alter table public.course_classes add column if not exists price_per_session int;
alter table public.course_classes add column if not exists material_fee int not null default 0;

-- 2. 期別表 + 課堂新欄位（型別自動對齊現有 id）
do $$
declare
  t_class   text;
  t_session text;
begin
  select format_type(a.atttypid, a.atttypmod) into t_class
    from pg_attribute a where a.attrelid = 'public.course_classes'::regclass and a.attname = 'id';
  select format_type(a.atttypid, a.atttypmod) into t_session
    from pg_attribute a where a.attrelid = 'public.course_class_sessions'::regclass and a.attname = 'id';

  execute format($f$
    create table if not exists public.course_class_terms (
      id                 uuid primary key default gen_random_uuid(),
      course_class_id    %1$s not null references public.course_classes(id) on delete cascade,
      term_number        int not null,
      total_sessions     int not null,
      price_per_session  int,                 -- 當期單價（開期時從班級設定複製，之後改設定不影響這期）
      material_fee       int not null default 0,
      note               text,
      created_at         timestamptz default now(),
      updated_at         timestamptz default now(),
      unique (course_class_id, term_number)
    )$f$, t_class);

  execute 'alter table public.course_class_sessions add column if not exists term_id uuid references public.course_class_terms(id) on delete cascade';
  execute 'alter table public.course_class_sessions add column if not exists cancel_reason text';
  execute format('alter table public.course_class_sessions add column if not exists extended_from_session_id %s', t_session);

end $$;

-- 行事曆「教室休假」：畫面存的是 CLASSROOM_CLOSED，但資料庫原本只允許 CLOSURE，補上讓兩種都能存
alter table public.calendar_day_overrides drop constraint if exists calendar_day_overrides_type_check;
alter table public.calendar_day_overrides add constraint calendar_day_overrides_type_check
  check (override_type in ('HOLIDAY', 'CLOSURE', 'CLASSROOM_CLOSED', 'SPECIAL_WORKDAY'));

create index if not exists course_class_terms_class_idx on public.course_class_terms(course_class_id, term_number);
create index if not exists course_class_sessions_term_idx on public.course_class_sessions(term_id);

-- 3. 預設收費（只填還沒設定的班）：圍棋 650＋教材 300；邏輯高階 600；其他邏輯 500
update public.course_classes c
   set price_per_session = 650, material_fee = 300
  from public.courses co
 where co.id = c.course_id and co.course_name like '%圍棋%' and c.price_per_session is null;

update public.course_classes c
   set price_per_session = case when c.class_name like '%高階%' then 600 else 500 end
  from public.courses co
 where co.id = c.course_id and co.course_name like '%邏輯%' and c.price_per_session is null;

-- 4. 已經排好的課程日期，自動整理成「第 1 期」
insert into public.course_class_terms (course_class_id, term_number, total_sessions, price_per_session, material_fee)
select c.id, 1, coalesce(c.total_sessions, 12), c.price_per_session, coalesce(c.material_fee, 0)
  from public.course_classes c
 where exists (select 1 from public.course_class_sessions s where s.course_class_id = c.id)
   and not exists (select 1 from public.course_class_terms t where t.course_class_id = c.id);

update public.course_class_sessions s
   set term_id = t.id
  from public.course_class_terms t
 where t.course_class_id = s.course_class_id
   and t.term_number = 1
   and s.term_id is null;

-- 5. 權限：登入的人都可以讀寫（誰看得到由系統頁面權限控制）
alter table public.course_class_terms enable row level security;
drop policy if exists "course_class_terms_authenticated" on public.course_class_terms;
create policy "course_class_terms_authenticated"
  on public.course_class_terms for all to authenticated
  using (true) with check (true);
