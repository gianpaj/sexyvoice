import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const db = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (
  new URL(db.API_URL).port !== '58321' ||
  !['127.0.0.1', 'localhost'].includes(new URL(db.API_URL).hostname)
) {
  throw new Error('Expected the isolated Supabase server on port 58321');
}

const supabase = createClient(db.API_URL, db.SECRET_KEY, {
  auth: { persistSession: false },
});
const credentials = {
  email: 'call-smoke@example.com',
  password: randomBytes(18).toString('hex'),
};
const {
  data: { user },
  error,
} = await supabase.auth.admin.createUser({
  ...credentials,
  email_confirm: true,
});
if (error || !user) {
  throw new Error('Could not create the smoke test account', { cause: error });
}

async function insert(table, row) {
  const { data, error: insertError } = await supabase
    .from(table)
    .insert({ ...row, is_public: true, user_id: user.id })
    .select('id')
    .single();
  if (insertError) {
    throw new Error(`Could not seed ${table}`, { cause: insertError });
  }
  return data.id;
}

const voiceId = await insert('voices', {
  feature: 'call',
  language: 'en',
  model: 'xai',
  name: 'Eve',
});
const promptId = await insert('prompts', {
  prompt:
    'You are a friendly voice assistant. Greet the caller briefly. When the caller asks you to repeat a word, say that word once and stop.',
  type: 'call',
});
await insert('characters', {
  image: 'ramona.webp',
  name: 'Call Smoke Test',
  prompt_id: promptId,
  session_config: { model: 'grok-voice-think-fast-2.0', temperature: 0.5 },
  voice_id: voiceId,
});

process.stdout.write(
  JSON.stringify({
    ...credentials,
    dbUrl: db.API_URL,
    publishableKey: db.PUBLISHABLE_KEY,
    secretKey: db.SECRET_KEY,
    userId: user.id,
  }),
);
