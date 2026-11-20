---
title: Risk tiers and the approval queue
description: How the marketing fork lets agents act alone on low-risk work, makes them wait for the owner on anything that raises spend, publishes, sends or deletes, and holds those waiting items in a queue instead of notifying overnight.
sidebar:
  order: 10
---

Card agents can complete routine work independently under the owner's standing rules. This includes internal Slack, tasks, documents, spreadsheets, email organization and routine customer or client replies. They verify facts and ask before refunds, legal matters or unusual promises. Payments, transfers, purchases, permanent deletion, account access changes and public publishing still require approval. Campaign actions must stay within an approved budget; actions whose effect on spend cannot be verified still ask.

## How the rules reach the trust check

Every card turn receives rules for its agent and client in addition to the owner's own rules. Routine email replies still pass the trust check, which considers the actual action and text; they are not automatically approved by the tier classifier. The model can make mistakes, so the distinction between routine replies and unusual promises is not a deterministic guarantee. The code policy continues to require approval for recognized money-moving, deletion, publication and potentially spend-increasing actions. Other actions, including connected MCP calls, are reviewed by the trust check.

## The queue

Anything a card has to ask about is the owner's decision, so every approval a card raises is recorded in the queue with its client, agent, card, the exact action and its arguments, why the agent needs it, what happens if the owner waits, and whether it is urgent. The approval itself is upstream's: the owner approves or declines it on its card in Nod, bound to that exact action, and the card's agent continues from the answer.

Before a Tier 2 action, the agent sends its reasons with the card's task update:

```json
{
  "action": "update",
  "id": "<card id>",
  "approval": {
    "why": "The client asked for this week's numbers.",
    "ifWaiting": "They get them tomorrow morning instead of tonight.",
    "urgent": "Only when waiting would cause real harm, with the reason."
  }
}
```

The next approval on that card within 10 minutes takes the note. Without one, the queue shows the card's title as the reason and says the agent didn't say what waiting costs. The note stays in the queue and never changes the approval question, which upstream writes and reviews from the action alone.

## Notifications

A queued item that isn't urgent doesn't notify: Nod web and the desktop app show no notification for it and Telegram or WhatsApp never receive it. It stays on its card in Nod until the owner opens it. The [morning digest](/how-it-works/morning-digest/) leads with the queue, and the owner answers each item there in Nod or Telegram. An item the agent marks urgent notifies at once, like any other question.

The code is in `src/server/agents/tiers.ts` (the tier policy and tier rules) and `src/server/agents/tier-queue.ts` (the queue, notes and hold). The upstream files it hooks into are listed in `docs/adr/0012-risk-tiers.md`.
