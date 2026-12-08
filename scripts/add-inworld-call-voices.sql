-- Public Inworld call voices cloned from the Grok voices Eve, Ara, and Rex.
-- See "Clone Grok call voices into Inworld" in scripts/README.md.
--
-- Run only after 20261204193000_drop_voice_owner_updates.sql, the SexyCall
-- worker that resolves built-in Inworld voices, and the web app that lists
-- them are all in production. Each row copies its owner, type, description,
-- and NSFW flag from the matching Grok row. Re-running adds nothing.

BEGIN;

INSERT INTO public.voices
  (user_id, name, language, model, feature, is_public, is_nsfw, type,
   description, sample_prompt, sample_url, sort_order)
SELECT
  grok.user_id, clone.inworld_id, 'multiple', 'inworld', 'call', TRUE,
  grok.is_nsfw, grok.type, grok.description,
  'Hi, it''s me. I''ve been waiting to hear your voice all day. Tell me what you''ve been up to.',
  clone.sample_url, clone.sort_order
FROM (VALUES
  ('Eve', 'default-g16raugwkppmeeuex7qjla__sexyvoice_eve_d',
   'https://files.sexyvoice.ai/inworld-eve.mp3', 5),
  ('Ara', 'default-g16raugwkppmeeuex7qjla__sexyvoice_ara',
   'https://files.sexyvoice.ai/inworld-ara.mp3', 6),
  ('Rex', 'default-g16raugwkppmeeuex7qjla__sexyvoice_rex',
   'https://files.sexyvoice.ai/inworld-rex.mp3', 7)
) AS clone (grok_name, inworld_id, sample_url, sort_order)
JOIN public.voices AS grok
  ON grok.name = clone.grok_name
 AND grok.model = 'xai'
 AND grok.feature = 'call'
 AND grok.is_public
WHERE NOT EXISTS (
  SELECT 1 FROM public.voices
  WHERE model = 'inworld' AND feature = 'call' AND is_public
    AND name = clone.inworld_id
);

-- A missing Grok row would silently skip its clone, so abort instead.
DO $$
BEGIN
  IF (SELECT count(*) FROM public.voices
      WHERE model = 'inworld' AND feature = 'call' AND is_public
        AND name IN ('default-g16raugwkppmeeuex7qjla__sexyvoice_eve_d',
                     'default-g16raugwkppmeeuex7qjla__sexyvoice_ara',
                     'default-g16raugwkppmeeuex7qjla__sexyvoice_rex')) <> 3 THEN
    RAISE EXCEPTION 'Expected 3 public Inworld call voices';
  END IF;
END $$;

COMMIT;
