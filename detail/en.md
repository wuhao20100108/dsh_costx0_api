# dsh_costx0_api

Adds a model to DeepSeek Harness that is answered by **you**. No API key, no token bill — the only cost is the time you spend typing the answer.

## How it works

1. After installation, Harness shows a one-time onboarding prompt that takes you straight to **Settings → dsh_costx0_api**.
2. Set a name there, and the model picker gains `<your-name>_AI(humAn being)`.
3. Pick it in a session and send a message. The Host adapter suspends that generation and drops the request into the Settings page inbox.
4. Open the inbox and write the answer yourself. On submit it streams back to the session as text (`block-start → text-delta → block-end → usage → finish`) and the model call completes.

Nothing leaves this machine between the call and your answer.

## Model name and reasoning levels

- The model is always `<name>_AI(humAn being)`: the name is yours, the `_AI(humAn being)` suffix is the fixed joke.
- Three reasoning levels: **Slack / Serious / Deep** (摸鱼 / 认真 / 深思 in Chinese). They do not change any parameters; they are forwarded with the request as a hint for how much effort to spend.
- Before a name is set, the provider advertises no models, so it never appears in the picker.

## Data and privacy

- The name is stored at `$DSH_HOME/dsh_costx0_api/settings.json` (`~/.dsh/dsh_costx0_api/settings.json` when `DSH_HOME` is unset), written via temp file + atomic rename.
- The plugin makes no external network requests and uploads neither conversations, names, nor answers.
- Pending requests live only in the Host process memory: they disappear when the Host restarts.

## Limits of this skeleton

- Text answers only; tool-call replay is not implemented. The inbox lists the request's available tools, but submissions are treated as text.
- One agent step = one human answer, so multi-step tasks ask repeatedly.
- Internal calls (title generation, compaction, subagents) that also use this model land in the same inbox and may queue up.
- If the calling session is cancelled, the adapter ends the generation with `finish { kind: 'aborted' }`.

## Uninstall

Disable or remove the bundle in **Settings → Plugins**. The model and Settings page disappear with it; `~/.dsh/dsh_costx0_api/settings.json` can be deleted by hand.
