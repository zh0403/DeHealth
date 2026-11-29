-- Migration: 005_google_embedded_vault_backups.sql
-- Description: PIN-protected E2EE Google-embedded wallet backup storage keyed by normalized Google user ID.
-- Only client-side PBKDF2 + AES-256-GCM encrypted private key ciphertext + 96-bit IV + schema_version
-- are persisted; recovery PINs, derived keys, and plaintext private keys never leave the device.

CREATE TABLE IF NOT EXISTS public.google_embedded_vault_backups (
    google_user_id TEXT PRIMARY KEY
        CHECK (length(trim(google_user_id)) > 0),
    wallet_address TEXT NOT NULL
        CHECK (wallet_address ~ '^0x[a-f0-9]{40}$'),
    encrypted_private_key TEXT NOT NULL
        CHECK (length(encrypted_private_key) > 0),
    iv TEXT NOT NULL
        CHECK (length(iv) >= 16),
    schema_version INTEGER NOT NULL DEFAULT 1
        CHECK (schema_version >= 1),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_google_embedded_vault_backups_updated_at
    ON public.google_embedded_vault_backups (updated_at DESC);

ALTER TABLE public.google_embedded_vault_backups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read google embedded vault backups"
    ON public.google_embedded_vault_backups;
CREATE POLICY "Allow read google embedded vault backups"
    ON public.google_embedded_vault_backups
    FOR SELECT
    USING (wallet_address ~ '^0x[a-f0-9]{40}$');

DROP POLICY IF EXISTS "Allow insert google embedded vault backups"
    ON public.google_embedded_vault_backups;
CREATE POLICY "Allow insert google embedded vault backups"
    ON public.google_embedded_vault_backups
    FOR INSERT
    WITH CHECK (
        (auth.role() IN ('anon', 'authenticated'))
        AND length(trim(google_user_id)) > 0
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
        AND length(encrypted_private_key) > 0
        AND length(iv) >= 16
        AND schema_version >= 1
    );

DROP POLICY IF EXISTS "Allow update google embedded vault backups"
    ON public.google_embedded_vault_backups;
CREATE POLICY "Allow update google embedded vault backups"
    ON public.google_embedded_vault_backups
    FOR UPDATE
    USING (wallet_address ~ '^0x[a-f0-9]{40}$')
    WITH CHECK (
        (auth.role() IN ('anon', 'authenticated'))
        AND length(trim(google_user_id)) > 0
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
        AND length(encrypted_private_key) > 0
        AND length(iv) >= 16
        AND schema_version >= 1
    );

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.google_embedded_vault_backups TO anon, authenticated;
