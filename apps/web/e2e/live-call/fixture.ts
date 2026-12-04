import { readFileSync } from 'node:fs';

const fixturePath = process.env.CALL_SMOKE_FIXTURE;
if (!fixturePath) {
  throw new Error(
    'Run this spec with pnpm --filter @sexyvoice/web test:e2e:call',
  );
}

const fixture: {
  dbUrl: string;
  email: string;
  password: string;
  publishableKey: string;
  secretKey: string;
  userId: string;
} = JSON.parse(readFileSync(fixturePath, 'utf8'));

export default fixture;
