-- ═══════════════════════════════════════════════════════════════════════════
-- Durcissement Supabase (Watch Party) — À EXÉCUTER MANUELLEMENT dans le SQL Editor Supabase.
-- Idempotent : peut être relancé. Aucune table ni colonne supprimée, aucune fonctionnalité retirée.
-- Étape 1 (ci-dessous) : contraintes de taille/format + bucket Storage limité → sans impact sur le fonctionnement actuel.
-- Étape 2 (commentée en bas) : RLS liée à auth.uid() → nécessite l'activation de "Anonymous sign-ins" + mise à jour du client.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Contraintes (NOT VALID : n'invalident pas les lignes existantes, s'appliquent aux nouvelles) ──
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'watch_rooms_media_url_https') then
    alter table public.watch_rooms add constraint watch_rooms_media_url_https
      check (media_url ~* '^(https?://|blob:)' and length(media_url) <= 2048) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'watch_rooms_title_len') then
    alter table public.watch_rooms add constraint watch_rooms_title_len
      check (length(title) <= 200 and length(host_name) <= 60) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'watch_room_messages_len') then
    alter table public.watch_room_messages add constraint watch_room_messages_len
      check (coalesce(length(content), 0) <= 2000 and length(participant_name) <= 60) not valid;
  end if;
end $$;

-- ── 2. Storage : bucket "watch_party" limité aux images ≤ 5 Mo ──
update storage.buckets
   set file_size_limit = 5242880,
       allowed_mime_types = array['image/png','image/jpeg','image/gif','image/webp']
 where id = 'watch_party';

-- ── 3. Nettoyage des salons expirés (évite l'accumulation de données) ──
-- (à planifier avec pg_cron si disponible : select cron.schedule('purge-rooms','0 * * * *', $$delete from public.watch_rooms where expires_at < now()$$);)

-- ═══════════════ ÉTAPE 2 — RLS (à activer SEULEMENT après mise à jour du client, voir README_SECURITY) ═══════════════
-- Objectif : seul l'hôte (host_id = auth.uid()) peut modifier/supprimer son salon ; seuls les participants lisent/écrivent
-- les messages ; la liste des salons n'est pas énumérable (accès par code via RPC join_room(code)).
-- alter table public.watch_rooms enable row level security;
-- create policy rooms_host_write on public.watch_rooms for all to authenticated
--   using (host_id = auth.uid()::text) with check (host_id = auth.uid()::text);
-- create or replace function public.join_room(p_code text) returns setof public.watch_rooms
--   language sql security definer set search_path = public as
--   $$ select * from public.watch_rooms where code = upper(p_code) and expires_at > now() limit 1 $$;
-- revoke all on function public.join_room(text) from public; grant execute on function public.join_room(text) to authenticated;
-- (À adapter au type réel de host_id / participant_id : ici supposés text.)
