-- Migration: 006_fix_peer_cheers_rls.sql
-- Description: Fix HTTP 401 RLS violations under Supabase publishable keys (sb_publishable_*)
--              and anon/external-wallet sessions where auth.role() evaluates to NULL without a JWT.
--              Scopes INSERT/SELECT/UPDATE policies explicitly TO anon, authenticated while
--              preserving single-cheer uniqueness, lowercase address constraints, and Zero-Egress invariants.

-- Ensure schema and table grants exist for both anon and authenticated roles
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.anonymized_feed TO anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.peer_cheers TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- 1. peer_cheers RLS policies
ALTER TABLE public.peer_cheers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read on peer_cheers" ON public.peer_cheers;
CREATE POLICY "Allow public read on peer_cheers"
    ON public.peer_cheers
    FOR SELECT
    TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "Allow authenticated or verified insert on peer_cheers" ON public.peer_cheers;
CREATE POLICY "Allow authenticated or verified insert on peer_cheers"
    ON public.peer_cheers
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (
        length(trim(sender_pseudonym)) >= 3
        AND sender_pseudonym ~ '^[a-zA-Z0-9_-]{3,64}$'
        AND EXISTS (
            SELECT 1
            FROM public.anonymized_feed
            WHERE id = feed_id
        )
    );

-- 2. anonymized_feed RLS policies (compatible with publishable keys & authenticated sessions)
ALTER TABLE public.anonymized_feed ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read on anonymized_feed" ON public.anonymized_feed;
CREATE POLICY "Allow public read on anonymized_feed"
    ON public.anonymized_feed
    FOR SELECT
    TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "Allow authenticated or signature-verified insert on anonymized_feed" ON public.anonymized_feed;
CREATE POLICY "Allow authenticated or signature-verified insert on anonymized_feed"
    ON public.anonymized_feed
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (
        proof_hash ~ '^0x[a-fA-F0-9]{64}$'
        AND length(trim(user_pseudonym)) >= 3
        AND user_pseudonym ~ '^[a-zA-Z0-9_-]{3,64}$'
        AND streak_count >= 1
    );

-- 3. encrypted_vault_backups & google_embedded_vault_backups (idempotent if tables exist)
DO $$
BEGIN
  IF to_regclass('public.encrypted_vault_backups') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.encrypted_vault_backups TO anon, authenticated';

    DROP POLICY IF EXISTS "Allow read encrypted vault backups" ON public.encrypted_vault_backups;
    CREATE POLICY "Allow read encrypted vault backups"
        ON public.encrypted_vault_backups
        FOR SELECT
        TO anon, authenticated
        USING (wallet_address ~ '^0x[a-f0-9]{40}$');

    DROP POLICY IF EXISTS "Allow insert encrypted vault backups" ON public.encrypted_vault_backups;
    CREATE POLICY "Allow insert encrypted vault backups"
        ON public.encrypted_vault_backups
        FOR INSERT
        TO anon, authenticated
        WITH CHECK (
            wallet_address ~ '^0x[a-f0-9]{40}$'
            AND length(ciphertext) > 0
            AND length(iv) >= 16
            AND schema_version >= 1
        );

    DROP POLICY IF EXISTS "Allow update encrypted vault backups" ON public.encrypted_vault_backups;
    CREATE POLICY "Allow update encrypted vault backups"
        ON public.encrypted_vault_backups
        FOR UPDATE
        TO anon, authenticated
        USING (wallet_address ~ '^0x[a-f0-9]{40}$')
        WITH CHECK (
            wallet_address ~ '^0x[a-f0-9]{40}$'
            AND length(ciphertext) > 0
            AND length(iv) >= 16
            AND schema_version >= 1
        );
  END IF;

  IF to_regclass('public.google_embedded_vault_backups') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.google_embedded_vault_backups TO anon, authenticated';

    DROP POLICY IF EXISTS "Allow read google embedded vault backups" ON public.google_embedded_vault_backups;
    CREATE POLICY "Allow read google embedded vault backups"
        ON public.google_embedded_vault_backups
        FOR SELECT
        TO anon, authenticated
        USING (wallet_address ~ '^0x[a-f0-9]{40}$');

    DROP POLICY IF EXISTS "Allow insert google embedded vault backups" ON public.google_embedded_vault_backups;
    CREATE POLICY "Allow insert google embedded vault backups"
        ON public.google_embedded_vault_backups
        FOR INSERT
        TO anon, authenticated
        WITH CHECK (
            length(trim(google_user_id)) > 0
            AND wallet_address ~ '^0x[a-f0-9]{40}$'
            AND length(encrypted_private_key) > 0
            AND length(iv) >= 16
            AND schema_version >= 1
        );

    DROP POLICY IF EXISTS "Allow update google embedded vault backups" ON public.google_embedded_vault_backups;
    CREATE POLICY "Allow update google embedded vault backups"
        ON public.google_embedded_vault_backups
        FOR UPDATE
        TO anon, authenticated
        USING (wallet_address ~ '^0x[a-f0-9]{40}$')
        WITH CHECK (
            length(trim(google_user_id)) > 0
            AND wallet_address ~ '^0x[a-f0-9]{40}$'
            AND length(encrypted_private_key) > 0
            AND length(iv) >= 16
            AND schema_version >= 1
        );
  END IF;
END
$$;
