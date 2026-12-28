-- =====================================================================
--  Central de Relatórios e Normas — schema.sql (versão 2.0)
--  Execute este script inteiro no SQL Editor do Supabase (pode ser
--  executado mais de uma vez com segurança: ele é idempotente).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Função utilitária: atualiza automaticamente a coluna updated_at
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- =====================================================================
-- 1. RELATÓRIOS
-- =====================================================================
create table if not exists public.relatorios (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  titulo          text not null check (char_length(btrim(titulo)) between 1 and 300),
  natureza        text not null default '' check (char_length(natureza) <= 120),
  tipo_relatorio  text not null default '' check (char_length(tipo_relatorio) <= 120),
  conteudo        text not null default '' check (char_length(conteudo) <= 200000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists relatorios_user_updated_idx
  on public.relatorios (user_id, updated_at desc);

drop trigger if exists relatorios_set_updated_at on public.relatorios;
create trigger relatorios_set_updated_at
  before update on public.relatorios
  for each row execute function public.set_updated_at();

-- =====================================================================
-- 2. MODELOS
-- =====================================================================
create table if not exists public.modelos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  titulo      text not null check (char_length(btrim(titulo)) between 1 and 300),
  secoes      jsonb not null default '[]'::jsonb check (jsonb_typeof(secoes) = 'array'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists modelos_user_updated_idx
  on public.modelos (user_id, updated_at desc);

-- v2: categoria do modelo (REDS, BOS, RAT, Ofício, Artigo, Aula, Sinopse, Release...)
alter table public.modelos add column if not exists categoria text not null default 'Outro';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'modelos_categoria_tamanho') then
    alter table public.modelos
      add constraint modelos_categoria_tamanho check (char_length(btrim(categoria)) between 1 and 60);
  end if;
end;
$$;
create index if not exists modelos_user_categoria_idx
  on public.modelos (user_id, categoria);

drop trigger if exists modelos_set_updated_at on public.modelos;
create trigger modelos_set_updated_at
  before update on public.modelos
  for each row execute function public.set_updated_at();

-- =====================================================================
-- 3. TIPOS DE NORMA
--    user_id NULL  => tipo padrão do sistema (visível a todos)
--    user_id = uid => tipo personalizado do usuário
-- =====================================================================
create table if not exists public.tipos_norma (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid null references auth.users (id) on delete cascade,
  nome        text not null check (char_length(btrim(nome)) between 1 and 100),
  created_at  timestamptz not null default now()
);

-- Sem duplicidade (ignora maiúsculas/minúsculas) dentro do mesmo "dono"
create unique index if not exists tipos_norma_unq
  on public.tipos_norma (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(nome)));

-- Impede que um usuário crie um tipo que já existe como tipo padrão
create or replace function public.tipos_norma_evitar_duplicado()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.nome := btrim(new.nome);
  if new.user_id is not null and exists (
    select 1 from public.tipos_norma t
    where t.user_id is null and lower(t.nome) = lower(new.nome)
  ) then
    raise exception 'Tipo de norma "%" já existe como tipo padrão.', new.nome
      using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists tipos_norma_evitar_duplicado on public.tipos_norma;
create trigger tipos_norma_evitar_duplicado
  before insert or update on public.tipos_norma
  for each row execute function public.tipos_norma_evitar_duplicado();

-- Tipos padrão do sistema (sem duplicidade)
insert into public.tipos_norma (user_id, nome) values
  (null, 'Boletim Técnico'),
  (null, 'Diretriz'),
  (null, 'Instrução Conjunta'),
  (null, 'Memorando'),
  (null, 'Manual Técnico-Profissional'),
  (null, 'Nota Técnica'),
  (null, 'Ofício'),
  (null, 'Instrução de Corregedoria'),
  (null, 'Lei Federal'),
  (null, 'Lei Estadual')
on conflict do nothing;

-- =====================================================================
-- 4. NORMAS
-- =====================================================================
create table if not exists public.normas (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tipo             text not null check (char_length(btrim(tipo)) between 1 and 100),
  numero           text not null check (char_length(btrim(numero)) between 1 and 120),
  assunto          text not null default '' check (char_length(assunto) <= 2000),
  link             text null check (link is null or link ~* '^https?://[^[:space:]]+$'),
  data_inicio      date null,
  data_fim         date null,
  revogada_manual  boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint normas_datas_validas check (data_inicio is null or data_fim is null or data_fim >= data_inicio)
);

create index if not exists normas_user_created_idx
  on public.normas (user_id, created_at desc);

drop trigger if exists normas_set_updated_at on public.normas;
create trigger normas_set_updated_at
  before update on public.normas
  for each row execute function public.set_updated_at();

-- =====================================================================
-- 5. ROW LEVEL SECURITY
-- =====================================================================
alter table public.relatorios  enable row level security;
alter table public.modelos     enable row level security;
alter table public.tipos_norma enable row level security;
alter table public.normas      enable row level security;

-- Apenas usuários autenticados acessam as tabelas (nada para "anon")
revoke all on public.relatorios, public.modelos, public.tipos_norma, public.normas from anon;
grant select, insert, update, delete
  on public.relatorios, public.modelos, public.tipos_norma, public.normas
  to authenticated;

-- ---------- relatorios ----------
drop policy if exists "relatorios_select_proprios" on public.relatorios;
drop policy if exists "relatorios_insert_proprios" on public.relatorios;
drop policy if exists "relatorios_update_proprios" on public.relatorios;
drop policy if exists "relatorios_delete_proprios" on public.relatorios;

create policy "relatorios_select_proprios" on public.relatorios
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "relatorios_insert_proprios" on public.relatorios
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "relatorios_update_proprios" on public.relatorios
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "relatorios_delete_proprios" on public.relatorios
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- modelos ----------
drop policy if exists "modelos_select_proprios" on public.modelos;
drop policy if exists "modelos_insert_proprios" on public.modelos;
drop policy if exists "modelos_update_proprios" on public.modelos;
drop policy if exists "modelos_delete_proprios" on public.modelos;

create policy "modelos_select_proprios" on public.modelos
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "modelos_insert_proprios" on public.modelos
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "modelos_update_proprios" on public.modelos
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "modelos_delete_proprios" on public.modelos
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- tipos_norma ----------
-- Leitura: tipos padrão (user_id nulo) + tipos do próprio usuário.
-- Escrita: somente os tipos do próprio usuário (padrões são somente leitura).
drop policy if exists "tipos_norma_select" on public.tipos_norma;
drop policy if exists "tipos_norma_insert_proprios" on public.tipos_norma;
drop policy if exists "tipos_norma_update_proprios" on public.tipos_norma;
drop policy if exists "tipos_norma_delete_proprios" on public.tipos_norma;

create policy "tipos_norma_select" on public.tipos_norma
  for select to authenticated using (user_id is null or (select auth.uid()) = user_id);
create policy "tipos_norma_insert_proprios" on public.tipos_norma
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "tipos_norma_update_proprios" on public.tipos_norma
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "tipos_norma_delete_proprios" on public.tipos_norma
  for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- normas ----------
drop policy if exists "normas_select_proprias" on public.normas;
drop policy if exists "normas_insert_proprias" on public.normas;
drop policy if exists "normas_update_proprias" on public.normas;
drop policy if exists "normas_delete_proprias" on public.normas;

create policy "normas_select_proprias" on public.normas
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "normas_insert_proprias" on public.normas
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "normas_update_proprias" on public.normas
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "normas_delete_proprias" on public.normas
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Atualiza o cache da API para reconhecer colunas novas imediatamente
notify pgrst, 'reload schema';

-- Fim do script.
