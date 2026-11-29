-- Migration: 008_harden_google_embedded_vault_rls.sql
-- Description: Revoke anonymous access to public.google_embedded_vault_backups and
-- enforce authenticated owner-only RLS policies bound to lower(auth.uid()::text) = google_user_id.
-- Idempotent: safe to run multiple times without modifying prior migrations.

REVOKE ALL ON TABLE public.google_embedded_vault_backups FROM anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_embedded_vault_backups TO authenticated;

ALTER TABLE public.google_embedded_vault_backups ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    policy_record RECORD;
BEGIN
    FOR policy_record IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'google_embedded_vault_backups'
    LOOP
        EXECUTE format(
            'DROP POLICY IF EXISTS %I ON public.google_embedded_vault_backups',
            policy_record.policyname
        );
    END LOOP;
END
$$;

CREATE POLICY "Allow authenticated owner read google embedded vault backups"
    ON public.google_embedded_vault_backups
    FOR SELECT
    TO authenticated
    USING (
        auth.uid() IS NOT NULL
        AND lower(auth.uid()::text) = google_user_id
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
    );

CREATE POLICY "Allow authenticated owner insert google embedded vault backups"
    ON public.google_embedded_vault_backups
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND lower(auth.uid()::text) = google_user_id
        AND length(trim(google_user_id)) > 0
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
        AND length(encrypted_private_key) > 0
        AND length(iv) >= 16
        AND schema_version >= 1
    );

CREATE POLICY "Allow authenticated owner update google embedded vault backups"
    ON public.google_embedded_vault_backups
    FOR UPDATE
    TO authenticated
    USING (
        auth.uid() IS NOT NULL
        AND lower(auth.uid()::text) = google_user_id
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
    )
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND lower(auth.uid()::text) = google_user_id
        AND length(trim(google_user_id)) > 0
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
        AND length(encrypted_private_key) > 0
        AND length(iv) >= 16
        AND schema_version >= 1
    );
