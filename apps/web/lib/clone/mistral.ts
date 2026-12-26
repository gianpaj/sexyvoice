import { Mistral } from '@mistralai/mistralai';

// Successful Voxtral calls finish within about 21 s. Without a limit, a
// stalled request waits for undici's 300 s headers timeout.
const MISTRAL_TIMEOUT_MS = 60_000;

let client: Mistral | undefined;

export function getMistralClient() {
  const apiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey) throw new Error('MISTRAL_API_KEY is not configured');
  client ??= new Mistral({ apiKey, timeoutMs: MISTRAL_TIMEOUT_MS });
  return client;
}
