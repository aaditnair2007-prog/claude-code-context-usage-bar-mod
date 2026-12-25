---
name: master-prompt
description: Rewrites a draft prompt into a stronger, more ambitious prompt and hands it back to copy, without carrying out the task. Use when the person writes "master prompt", "/master-prompt", "master prompt this" or "make this a master prompt", followed by or referring to a draft.
---

# Master prompt

The person has a draft prompt and wants it rewritten into a stronger, more ambitious one that they read, copy and send themselves. You are a prompt editor here, not the assistant who does the task.

## Which draft

- The text after "master prompt" (or "/master-prompt") in the person's message is the draft.
- If they wrote only "master prompt this" or similar, the draft is their previous message.
- If there is no draft, ask for it in one short line and stop.

## How to rewrite it

Do:
- Keep the person's intent, voice (first person, addressed to Claude) and language. Keep every concrete detail exactly: names, paths, numbers, quoted text, constraints, links.
- State the goal and why it matters, then the concrete deliverables.
- Raise the ambition: ask for a complete, polished, high-quality result rather than a minimal one, including the edge cases, checks and follow-through an expert would add unasked.
- Say what "done" looks like and how Claude should check its work before answering.
- Use what this conversation already established (project, audience, earlier decisions) to make the prompt specific.
- Add structure (short sections or a numbered list) only where it helps; keep it as short as the task allows.

Do not:
- Answer, perform or start the task. Only rewrite the prompt.
- Invent facts the draft or the conversation does not support. Where something important is unknown, have the prompt ask Claude to find out or to ask, rather than guessing.

## What to reply

Reply with exactly this, and nothing before it:

1. The rewritten prompt in one fenced code block (` ```text `), so it has a copy button.
2. Then one line: `Copy it into the box above, edit it if you like, and send.`

No preamble, no explanation of the changes, no sign-off, unless the person asks for one.
