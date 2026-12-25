import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Create the model bind mount as the developer before Docker can create it as root.
mkdirSync('models', { recursive: true, mode: 0o755 });
const secret = () => randomBytes(32).toString('hex');
const localUrl = (password) =>
  `postgresql://pendant_api:${encodeURIComponent(password)}@db:5432/pendant`;
const template = readFileSync('.env.example', 'utf8');
try {
  const generated = template
    .replace(/^DATABASE_URL=$/m, `DATABASE_URL=${localUrl(secret())}`)
    .replace(
      /^(POSTGRES_PASSWORD|WORKER_DB_PASSWORD|AI_DB_PASSWORD|AUTH_SECRET)=$/gm,
      (line) => line + secret(),
    );
  writeFileSync('.env', generated, { mode: 0o600, flag: 'wx' });
  console.log('Created .env for local use');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  const current = parseEnv(readFileSync('.env', 'utf8'));
  const additions = [];
  if (current.DATABASE_URL === undefined && current.API_DB_PASSWORD) {
    additions.push(`DATABASE_URL=${localUrl(current.API_DB_PASSWORD)}`);
  }
  if (current.AUTH_SECRET === undefined) additions.push(`AUTH_SECRET=${secret()}`);
  if (current.WORKER_DB_PASSWORD === undefined) additions.push(`WORKER_DB_PASSWORD=${secret()}`);
  if (current.AI_DB_PASSWORD === undefined) additions.push(`AI_DB_PASSWORD=${secret()}`);
  if (additions.length) appendFileSync('.env', `\n${additions.join('\n')}\n`);
  console.log('Preserved existing .env values');
}
