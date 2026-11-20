import assert from 'node:assert/strict';
import test from 'node:test';
import { actionTier, tierRules } from '../src/server/agents/tiers.ts';
import { tierInstructions } from '../src/server/agents/tier-queue.ts';

test('routine email is reviewed under standing rules instead of always requiring approval', () => {
  for (const action of [
    'GMAIL_SEND_EMAIL',
    'GMAIL_REPLY_TO_EMAIL',
    'mcp__krowdit__support_mail_gmail_reply',
  ])
    assert.notEqual(actionTier(action, {})?.tier, 2, action);
  assert.match(
    tierRules({ name: 'writer', title: 'Writer' }, { name: 'client', title: 'Client' }),
    /routine.*(email|repl)/i,
  );
});

test('routine internal planning is permitted while significant actions still require review', () => {
  const rules = tierRules({ name: 'writer', title: 'Writer' }, { name: 'client', title: 'Client' });
  assert.match(rules, /tasks.*(spreadsheet|document)/i);
  assert.match(rules, /refund|legal/i);
  assert.match(tierInstructions, /routine.*(email|repl)/i);
  for (const action of [
    'STRIPE_CREATE_REFUND',
    'GMAIL_DELETE_MESSAGE',
    'STRIPE_PAYOUT',
    'META_UPDATE_BUDGET',
  ])
    assert.equal(actionTier(action, {})?.tier, 2, action);
});

test('high-risk actions inside an MCP call still require approval', () => {
  for (const [tool, input] of [
    ['growth_stripe_create_refund', { amount: 100 }],
    ['mail_gmail_delete_message', { id: 'synthetic' }],
    ['growth_meta_update_campaign', { daily_budget: 100 }],
    ['google_workspace_grant_access', { user: 'synthetic@example.test' }],
  ] as const)
    assert.equal(actionTier('CONNECTED_MCP_CALL', { tool, input })?.tier, 2, tool);
  assert.notEqual(
    actionTier('CONNECTED_MCP_CALL', {
      tool: 'support_mail_gmail_reply',
      input: { body: 'Here is the requested information.' },
    })?.tier,
    2,
  );
});
