/**
 * New followers since the last run.
 *
 *   KLUPT_API_KEY=kd_test_... npx tsx examples/new-followers-diff.ts nasa
 *
 * Instagram does not share follow dates, so we save the newest followers to a
 * file and compare on the next run (run it on a schedule, e.g. hourly).
 * We ask for newest first, so the first pages hold every new follower (3 credits a page).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { Klupt } from 'klupt';

const username = process.argv[2] ?? 'nasa';
const snapshotFile = `${username}-followers.json`;
const klupt = new Klupt();

// The newest 100 followers (4 pages of 25). Raise the limit for busy accounts.
const latest: string[] = [];
for await (const page of klupt.followers.pages(username, { strictOrder: true, maxPages: 4 })) {
  if (page.meta.order !== 'newest_first') {
    console.log('This list did not come back newest first. Nothing saved: run again later.');
    process.exit(1);
  }
  latest.push(...page.data.map((user) => user.username));
}

let previous: string[] | null = null;
try {
  previous = JSON.parse(await readFile(snapshotFile, 'utf8'));
} catch {
  // first run
}

if (previous) {
  const known = new Set(previous);
  const added = latest.filter((u) => !known.has(u));
  console.log(added.length ? `New followers of @${username}:\n${added.map((u) => `  @${u}`).join('\n')}` : 'No new followers.');
} else {
  console.log(`Saved the newest ${latest.length} followers of @${username}. Run again later to see who is new.`);
}
// Note: an account missing from one call is NOT an unfollow (a page can be one row short).
await writeFile(snapshotFile, JSON.stringify(latest));
