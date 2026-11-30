# Next.js route handler

Copy `app/api/recent-follows/[username]/route.ts` into your app, then:

```bash
npm install klupt
echo "KLUPT_API_KEY=kd_test_your_key" >> .env.local   # server-only, never NEXT_PUBLIC_
```

Call it from the browser:

```ts
const res = await fetch(`/api/recent-follows/${username}`);
const { recentFollows } = await res.json();
```
