# claude-code-context-usage-bar-mod

**master-bar** is a Claude Code mod that adds one bar above the prompt box, in the terminal and in the Desktop app's Code tab:

- **Rings** show how full the context window is and how much of the 5-hour and 7-day usage limits is used. They are green under 60%, amber up to 85% and red above. When there is room, each also shows when it resets.
- **Prompt cache** shows `warm` with the minutes left before it expires, or `cold`.
- **✦ Master prompt** rewrites the draft in your prompt box into a stronger, more ambitious prompt and puts it back in the box, so you can read it before you send it. **Undo** puts your original draft back.

The bar only reads figures Claude Code already has (the same ones its status line and `/context` use) and makes no model calls. Only a press of Master prompt calls the model:

- **Warm cache:** it rewrites over the conversation so far, served from the cache, so the rewrite knows what you are working on.
- **Cold cache:** it makes one standalone call, so you don't pay to re-read the whole conversation.

**Keys:** click the bar or press ctrl+x tab to focus it, then press `m` for Master prompt, `u` for Undo or `c` to cancel a rewrite.

The 5-hour and 7-day rings fill in on a Claude subscription once the first reply of a session arrives. With an API key they show a dash.

## Install

At the prompt of a terminal session:

```
/plugin install master-bar --marketplace aaditnair2007-prog/claude-code-context-usage-bar-mod
```

Answer `y` to add the marketplace, then pick the **user** scope so it loads in every session.

From a shell:

```bash
claude plugin install master-bar --marketplace aaditnair2007-prog/claude-code-context-usage-bar-mod
```

In the Desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `aaditnair2007-prog/claude-code-context-usage-bar-mod`, then Add plugin.

To remove it: `claude plugin uninstall master-bar`.

## Master prompt in regular Claude chats

Mods only run in Claude Code, so the bar can't appear in regular Claude chats. The Master prompt rewrite is available there as a skill in [`chat-skill/master-prompt`](chat-skill/master-prompt/SKILL.md):

1. Zip the `master-prompt` folder.
2. Upload the zip on claude.ai under Settings → Capabilities → Skills.
3. In any chat, type `master prompt:` followed by your draft, or send a draft and then write `master prompt this`.

Claude replies with only the rewritten prompt, in a box with a copy button.

## Development

- `hooks/register.tsx` is the mod.
- `types/index.d.ts` declares the values it keeps in `$.state`.
- `tests/band.test.tsx` holds its tests.

Validate it and run the tests:

```bash
claude plugin validate .
```

```bash
claude plugin test .
```

## License

MIT
