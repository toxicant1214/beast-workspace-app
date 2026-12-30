-- 問班紀錄：一位家長一筆，孩子放在 children（可多個）。
-- 有家長電話和孩子姓名：只有主管，和在「權限設定」被開「問班紀錄」的老師看得到。
create table public.inquiries (
  id uuid primary key default gen_random_uuid(),
  parent_phone text not null default '',
  -- [{ id, name, school, grade(0=幼兒園,1-6), cares:[key], courses:[key] }]
  children jsonb not null default '[]'::jsonb check (jsonb_typeof(children) = 'array'),
  status text not null default 'booked'
    check (status in ('booked', 'visited', 'considering', 'enrolled', 'declined')),
  visit_at timestamptz,
  next_contact_on date,
  concerns text not null default '',
  note text not null default '',
  created_by uuid default public.current_teacher_id() references public.teachers(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.inquiries enable row level security;
revoke all on public.inquiries from anon;
grant select, insert, update, delete on public.inquiries to authenticated;

create policy inquiries_select on public.inquiries
  for select to authenticated using (public.can_view_module('inquiries'));
create policy inquiries_insert on public.inquiries
  for insert to authenticated with check (public.can_edit_module('inquiries'));
create policy inquiries_update on public.inquiries
  for update to authenticated
  using (public.can_edit_module('inquiries')) with check (public.can_edit_module('inquiries'));
create policy inquiries_delete on public.inquiries
  for delete to authenticated using (public.is_workspace_admin());

create index inquiries_created_by_idx on public.inquiries (created_by);

create trigger inquiries_set_updated_at before update on public.inquiries
  for each row execute function public.set_updated_at();
create trigger zz_audit_delete after delete on public.inquiries
  for each row execute function public.audit_delete();
