-- =====================================================================
--  Central de Relatórios e Normas — migration-v2.sql
--  Atualiza um banco da versão 1 para a versão 2.
--
--  • NÃO apaga nem altera nenhum relatório, modelo, norma ou tipo já salvo.
--  • Apenas ACRESCENTA a coluna "categoria" na tabela de modelos.
--    Modelos existentes recebem a categoria "Outro" (pode ser trocada depois
--    em Meus Modelos → Editar).
--  • Pode ser executado mais de uma vez sem problemas.
--
--  Como usar: Supabase → SQL Editor → New query → cole tudo → Run.
-- =====================================================================

alter table public.modelos
  add column if not exists categoria text not null default 'Outro';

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

-- Faz a API do Supabase reconhecer a nova coluna imediatamente
notify pgrst, 'reload schema';

-- Conferência (opcional): mostra quantos modelos existem por categoria
select categoria, count(*) as modelos from public.modelos group by categoria order by categoria;
