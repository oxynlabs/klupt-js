/**
 * Who did @user recently follow?
 *
 *   KLUPT_API_KEY=kd_test_... npx tsx examples/recent-follows.ts natgeo
 *
 * The following list comes back in Instagram's real newest-first order:
 * position 1 is the account they followed most recently.
 */
import { Klupt, NotFoundError, PermissionDeniedError } from 'klupt';

const username = process.argv[2] ?? 'natgeo';
const klupt = new Klupt(); // reads KLUPT_API_KEY

try {
  const { data, meta } = await klupt.following(username);
  console.log(`@${username} most recently followed (order: ${meta.order}):`);
  for (const user of data.slice(0, 20)) {
    console.log(`${String(user.position).padStart(3)}. @${user.username}${user.full_name ? ` (${user.full_name})` : ''}`);
  }
  console.log(`\nCost: ${meta.credits_charged} credits${meta.cached ? ' (cached)' : ''}, ${meta.credits_remaining} left.`);
} catch (err) {
  if (err instanceof PermissionDeniedError && err.code === 'private_account') console.error(`@${username} is private.`);
  else if (err instanceof NotFoundError) console.error(`@${username} does not exist.`);
  else throw err;
}
