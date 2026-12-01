// Applies db/schema.sql to DATABASE_URL. Usage: node scripts/migrate.mjs
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

function loadEnv() {
  for (const f of ['.env.local', '../.env.local']) {
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  }
}
loadEnv();
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
const schema = fs.readFileSync(path.join('db', 'schema.sql'), 'utf8');
await sql.unsafe(schema);
const t = await sql`select table_name from information_schema.tables where table_schema='public' order by 1`;
console.log('Tables:', t.map((r) => r.table_name).join(', '));
await sql.end();
