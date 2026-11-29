-- Migration: 004_encrypted_vault_backups.sql
-- Description: Zero-Knowledge E2EE cross-device vault backup storage keyed by lowercase wallet address.
-- Only client-side AES-256-GCM encrypted ciphertext + 96-bit IV + schema_version are persisted;
-- derived encryption keys and raw biometrics never leave the device.

CREATE TABLE IF NOT EXISTS public.encrypted_vault_backups (
    wallet_address TEXT PRIMARY KEY
        CHECK (wallet_address ~ '^0x[a-f0-9]{40}$'),
    ciphertext TEXT NOT NULL
        CHECK (length(ciphertext) > 0),
    iv TEXT NOT NULL
        CHECK (length(iv) >= 16),
    schema_version INTEGER NOT NULL DEFAULT 1
        CHECK (schema_version >= 1),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_encrypted_vault_backups_updated_at
    ON public.encrypted_vault_backups (updated_at DESC);

ALTER TABLE public.encrypted_vault_backups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read encrypted vault backups"
    ON public.encrypted_vault_backups;
CREATE POLICY "Allow read encrypted vault backups"
    ON public.encrypted_vault_backups
    FOR SELECT
    USING (wallet_address ~ '^0x[a-f0-9]{40}$');

DROP POLICY IF EXISTS "Allow insert encrypted vault backups"
    ON public.encrypted_vault_backups;
CREATE POLICY "Allow insert encrypted vault backups"
    ON public.encrypted_vault_backups
    FOR INSERT
    WITH CHECK (
        (auth.role() IN ('anon', 'authenticated'))
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
        AND length(ciphertext) > 0
        AND length(iv) >= 16
        AND schema_version >= 1
    );

DROP POLICY IF EXISTS "Allow update encrypted vault backups"
    ON public.encrypted_vault_backups;
CREATE POLICY "Allow update encrypted vault backups"
    ON public.encrypted_vault_backups
    FOR UPDATE
    USING (wallet_address ~ '^0x[a-f0-9]{40}$')
    WITH CHECK (
        (auth.role() IN ('anon', 'authenticated'))
        AND wallet_address ~ '^0x[a-f0-9]{40}$'
        AND length(ciphertext) > 0
        AND length(iv) >= 16
        AND schema_version >= 1
    );

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.encrypted_vault_backups TO anon, authenticated;
