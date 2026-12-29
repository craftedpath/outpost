# Cloud threads

A thread in a Git folder can run on its own Linux machine, so work continues while the Mac sleeps and heavy jobs do not slow it down. Built December 24, 2026, following how Amp runs its remote threads.

**One machine per thread.** Machines run on the user's own E2B account, with 4 vCPU and 8 GB. E2B was chosen over Cloudflare Containers and Fly.io because pausing keeps memory and processes, and a prepared project can be saved as an image. There is no Outpost server, so the app stays local-first and works in full without any of this.

**The thread's branch is the meeting point.** A cloud thread always has a worktree on the Mac. Before a turn, Mac edits go up as Git bundles. After it, commits and uncommitted files come back, so Changes, review and merge work as they do for a local branch. The machine gets no Git remote and no push access.

**The turn outlives the connection.** A runner on the machine starts Claude Code, Codex or Pi and writes its events to a file, which the Mac follows. Quitting Outpost detaches. The next start replays the file and carries on. On E2B's free plan a machine runs for up to an hour without the Mac, then pauses with its memory kept until the Mac reconnects. Ten minutes after a turn it goes to sleep.

**Outpost tools stay on the Mac.** Records, memory, the browser and MCP servers are called from the machine but run on the Mac behind the usual permission check. With the Mac offline they return an error saying so. The agent's own file and shell tools run without asking, because the machine holds only this thread.

**Claude sign-in.** Anthropic does not allow other products to collect or pass on Claude credentials. The user runs `claude setup-token` in a real terminal on their own machine, and the token stays in a private file there. Outpost saves an image of that machine so later ones start signed in. The agent on the machine could read that file, and the image is in the user's E2B account. Settings says where the sign-in is kept.

**No falling back.** Usage limits do not move a cloud thread to another model. Google Antigravity models get a message asking for a different one.

**Codex sign-in.** Added December 24, 2026. Copying one signed-in image to every machine, as for Claude, would break Codex: OpenAI's docs say one `auth.json` must not be shared by several machines, because its refresh token changes on every use. Signing in on each machine would mean a code per thread, and E2B's shared volumes were in private beta. Instead the Mac's Codex hands out its access token, which lasts about 10 days and cannot renew itself, so the Mac's sign-in is safe and a turn can finish with the Mac asleep. Outpost stores it as a secret in the user's E2B account, one per Outpost install. The machine holds a stand-in with the same account and end date, and E2B's outbound proxy swaps in the real token on requests to ChatGPT. The agent can still make ChatGPT requests while its machine runs, but it cannot read or copy the token. A renewal reaches running and sleeping machines without a restart. The token does leave the Mac, so the user turns it on in Settings, and turning it off deletes the secret.

Tested on E2B on December 24, 2026 with made-up tokens and a stand-in for ChatGPT: plain requests, WebSockets, renewal during a turn, pause and resume, and deletion. "Sign in with ChatGPT", OpenAI's documented way for other apps to use a plan, was not used because its access tokens last one hour, too short for a turn with the Mac asleep. Claude's token stays on the machine, because Anthropic does not let other products store it. `chatgptAuthTokens` and `getAuthStatus` are part of Codex's experimental app-server protocol, so check them first if a Codex update breaks cloud turns. The machine gets the same Codex version as the Mac.

**API keys, through Pi.** Added December 25, 2026. Models from OpenRouter, OpenAI, Anthropic, Google, Meta, Fireworks and other providers run on Pi, as on the Mac, billed to the user's own key. The key takes the same path as the Codex token: a secret in the user's E2B account, added to the machine's requests to that provider by E2B's proxy, only while a turn runs. The agent cannot read the key, but during a turn it could send its own requests to that provider. The user turns this on in Settings. Turning it off, or removing the key from Outpost, deletes the copy. Providers that need a subscription sign-in, a local address or signed requests (Amazon Bedrock, Vertex) are refused with a message.

API calls cost money as they happen, so each message has a limit, $5 unless the user changes it. The runner adds up the cost Pi reports and stops the turn there, even with the Mac asleep. It does not count web searches or models without a listed price, and the call that crosses the limit still completes.

Tested on E2B on December 25, 2026 with made-up keys: installing Pi, all three key headers, the end of signing after a turn, and a rejected key.

**Setup is cached.** The first thread in a project installs from its lockfiles and saves an image for 72 hours, or until the lockfiles or setup change. Later threads start from it.

**Spending.** The monthly limit starts at $25 and stops new turns, not one already running. The figure in Settings is Outpost's estimate from running time.

**Merging ends the machine.** The thread returns to the shared folder and the merge message says where it runs next. Files Git ignores never reach the Mac, so Outpost lists the ones the thread made and asks before a merge deletes them. Installed packages, build output and logs are left out, because a warning on every merge would be ignored. Added December 24, 2026, after a QA page was lost this way.

**Picking the place.** The composer picker sits after permissions, with Local and Cloud. It shows only for Git folders once cloud is set up. Schedules always run on the Mac. The phone has the same picker since 0.18.0, as an icon after permissions that opens a sheet. A new chat there changes the folder's choice on the Mac, so both always agree, and the sheet explains why a chat can't move instead of a dead button. The phone still works through the Mac: with the Mac asleep it can't start, move or follow a cloud chat.

## `.outpost/cloud.json`

Optional, committed with the project:

```json
{
  "setup": "composer install && npm ci",
  "files": [".env.testing"],
  "secrets": ["fal"]
}
```

- `setup` replaces the detected install command.
- `files` are ignored files to copy to the machine, up to 20 MB each.
- `secrets` are names from Outpost's vault to set as environment variables on the machine.
