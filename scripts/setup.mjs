import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const template = readFileSync('.env.example', 'utf8');
try {
  writeFileSync(
    '.env',
    template.replace(
      /^(POSTGRES_PASSWORD|API_DB_PASSWORD|AUTH_SECRET)=$/gm,
      (line) => line + randomBytes(32).toString('hex'),
    ),
    { mode: 0o600, flag: 'wx' },
  );
  console.log('Created .env for local use');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  if (!/^AUTH_SECRET=/m.test(readFileSync('.env', 'utf8'))) {
    appendFileSync('.env', `\nAUTH_SECRET=${randomBytes(32).toString('hex')}\n`);
    console.log('Added independent local auth secret');
  } else console.log('Keeping existing .env');
}
