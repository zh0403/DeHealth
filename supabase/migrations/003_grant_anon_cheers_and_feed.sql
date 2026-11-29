-- Migration: 003_grant_anon_cheers_and_feed.sql
-- Description: Grant explicit table and sequence privileges to anon and authenticated roles while preserving RLS and single-cheer constraints.

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.anonymized_feed TO anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.peer_cheers TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
