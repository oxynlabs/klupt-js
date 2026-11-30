/**
 * Export who an account follows to CSV, newest first.
 *
 *   KLUPT_API_KEY=kd_test_... npx tsx examples/export-following-csv.ts natgeo 1000
 *
 * About 200 accounts a page, 2 credits a page.
 */
import { createWriteStream } from 'node:fs';
import { Klupt } from 'klupt';

const username = process.argv[2] ?? 'natgeo';
const limit = Number(process.argv[3] ?? 1000);
const klupt = new Klupt();

const csv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const out = createWriteStream(`${username}-following.csv`);
out.write('position,id,username,full_name,is_verified,is_private\n');

let rows = 0;
for await (const u of klupt.following.iterate(username, { limit })) {
  out.write([u.position, u.id, u.username, u.full_name, u.is_verified, u.is_private].map(csv).join(',') + '\n');
  rows++;
}
out.end();
console.log(`Wrote ${rows} rows to ${username}-following.csv`);
