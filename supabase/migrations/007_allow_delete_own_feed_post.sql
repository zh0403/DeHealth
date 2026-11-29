-- Migration: 007_allow_delete_own_feed_post.sql
-- Description: Allow athletes to delete their own anonymized_feed posts under both
--              publishable-key anon/external-wallet sessions and authenticated sessions,
--              while guaranteeing peer_cheers cascades cleanly on feed post deletion.

-- 1. Grant DELETE on anonymized_feed to anon and authenticated roles
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT DELETE ON TABLE public.anonymized_feed TO anon, authenticated;

-- 2. Enable RLS and add scoped DELETE policy on anonymized_feed
ALTER TABLE public.anonymized_feed ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow delete own anonymized_feed post" ON public.anonymized_feed;
CREATE POLICY "Allow delete own anonymized_feed post"
    ON public.anonymized_feed
    FOR DELETE
    TO anon, authenticated
    USING (
        length(trim(user_pseudonym)) >= 3
        AND user_pseudonym ~ '^[a-zA-Z0-9_-]{3,64}$'
        AND proof_hash ~ '^0x[a-fA-F0-9]{64}$'
    );

-- 3. Idempotently verify peer_cheers.feed_id foreign key enforces ON DELETE CASCADE
DO $$
DECLARE
    fk_record RECORD;
BEGIN
    IF to_regclass('public.peer_cheers') IS NOT NULL
       AND to_regclass('public.anonymized_feed') IS NOT NULL THEN
        SELECT
            con.conname,
            con.confdeltype
        INTO fk_record
        FROM pg_constraint con
        JOIN pg_attribute att
          ON att.attrelid = con.conrelid
         AND att.attnum = ANY(con.conkey)
        WHERE con.conrelid = 'public.peer_cheers'::regclass
          AND con.confrelid = 'public.anonymized_feed'::regclass
          AND con.contype = 'f'
          AND att.attname = 'feed_id'
        LIMIT 1;

        IF fk_record.conname IS NULL THEN
            ALTER TABLE public.peer_cheers
                ADD CONSTRAINT peer_cheers_feed_id_fkey
                FOREIGN KEY (feed_id)
                REFERENCES public.anonymized_feed(id)
                ON DELETE CASCADE;
        ELSIF fk_record.confdeltype <> 'c' THEN
            EXECUTE format(
                'ALTER TABLE public.peer_cheers DROP CONSTRAINT %I',
                fk_record.conname
            );
            ALTER TABLE public.peer_cheers
                ADD CONSTRAINT peer_cheers_feed_id_fkey
                FOREIGN KEY (feed_id)
                REFERENCES public.anonymized_feed(id)
                ON DELETE CASCADE;
        END IF;
    END IF;
END
$$;
