import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  desktopBrowserCall,
  compactTaboolaSettings,
  readDesktopActionReview,
} from '../src/server/desktop-bridge.ts';

test('Taboola inspection keeps settings evidence inline without recycling the report controls', () => {
  const url = 'https://ads.realizeperformance.com/campaigns/campaign/edit/fixture/42?accountId=123';
  const page = {
    url,
    title: 'Campaign settings',
    text:
      'Unrelated report\n'.repeat(2000) +
      '\nDaily Budget\n13.30 USD\nChoose ad delivery method\nA/B Testing\nEnd Date\nNo End Date',
    controls: [{ selector: '#save', text: 'Save' }],
  };
  const result = { content: [{ type: 'text', text: JSON.stringify(page) }] };
  const compact = JSON.stringify(compactTaboolaSettings(result, [url]));
  assert.match(compact, /13\.30 USD/);
  assert.match(compact, /A\/B Testing/);
  assert.doesNotMatch(compact, /#save/);
  assert.ok(compact.length < 6000);
  assert.equal(compactTaboolaSettings(result, [url.replace('123', '456')]), result);
});

test('desktop attestation binds a trusted turn and exact arguments to the configured MCP', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nod-desktop-test-'));
  const keyPath = join(dir, 'key');
  const key = Buffer.alloc(32, 7);
  await writeFile(keyPath, key.toString('hex'), { mode: 0o600 });
  const config = { endpoint: 'https://mcp.example.test/mcp/agents', keyPath };
  const call = {
    service: 'krowdit',
    endpoint: config.endpoint,
    tool: 'desktop_browser_open',
    input: { url: 'https://example.com/' },
    turnId: 'turn-1',
  };
  try {
    const result = await desktopBrowserCall(config, call);
    const auth = result.nod_auth as { payload: string; signature: string };
    assert.equal(auth.signature, createHmac('sha256', key).update(auth.payload).digest('hex'));
    const claim = JSON.parse(Buffer.from(auth.payload, 'base64url').toString());
    assert.equal(claim.turnId, 'turn-1');
    assert.equal(claim.operation, 'open');
    assert.deepEqual(claim.args, call.input);
    const action = {
      ...call,
      tool: 'desktop_browser_action',
      input: { action: 'click', selector: '#publish' },
    };
    const review = await desktopBrowserCall(config, { ...action, review: 'inspect' });
    assert.equal(
      JSON.parse(Buffer.from(review.nod_auth.payload, 'base64url').toString()).review,
      'inspect',
    );
    assert.equal(Object.hasOwn(review, 'review'), false);
    const direct = await desktopBrowserCall(config, { ...action, review: 'direct' });
    const directClaim = JSON.parse(Buffer.from(direct.nod_auth.payload, 'base64url').toString());
    assert.equal(directClaim.review, 'direct');
    assert.deepEqual(directClaim.args, action.input);
    assert.equal(Object.hasOwn(direct, 'review'), false);
    await assert.rejects(
      desktopBrowserCall(config, {
        ...action,
        input: { ...action.input, review: 'inspect' },
      }),
      /arguments/i,
    );
    await assert.rejects(
      desktopBrowserCall(config, { ...call, review: 'inspect' }),
      /review operation/i,
    );
    await assert.rejects(
      desktopBrowserCall(config, { ...call, endpoint: 'https://evil.example/mcp' }),
      /connection/i,
    );
    await assert.rejects(desktopBrowserCall(config, { ...call, turnId: '' }), /turn/i);
    await assert.rejects(
      desktopBrowserCall(config, { ...call, input: { url: 'https://example.com/', nod_auth: {} } }),
      /arguments/i,
    );
    await chmod(keyPath, 0o644);
    await assert.rejects(desktopBrowserCall(config, call), /permissions/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('desktop review rejects an old extension response without a verified action', () => {
  const result = {
    content: [
      { type: 'text', text: JSON.stringify({ url: 'https://example.com/', performed: 'click' }) },
    ],
  };
  assert.throws(() => readDesktopActionReview(result), /could not verify this control/i);
});

test('desktop upload attestation binds the selected filename and control to the running turn', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nod-upload-test-'));
  const keyPath = join(dir, 'key');
  await writeFile(keyPath, Buffer.alloc(32, 7).toString('hex'), { mode: 0o600 });
  try {
    const result = await desktopBrowserCall(
      { endpoint: 'https://mcp.example.test', keyPath },
      {
        service: 'krowdit',
        endpoint: 'https://mcp.example.test',
        tool: 'desktop_browser_upload',
        input: { name: 'example.txt', selector: '#file', url: 'https://example.com/upload' },
        turnId: 'turn-1',
      },
    );
    const auth = result.nod_auth as { payload: string };
    const claim = JSON.parse(Buffer.from(auth.payload, 'base64url').toString());
    assert.deepEqual(claim.args, {
      name: 'example.txt',
      selector: '#file',
      url: 'https://example.com/upload',
    });
    assert.equal(claim.turnId, 'turn-1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('desktop upload submit remains bound to its turn and observed button', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nod-submit-test-'));
  const keyPath = join(dir, 'key');
  await writeFile(keyPath, Buffer.alloc(32, 7).toString('hex'), { mode: 0o600 });
  try {
    const result = await desktopBrowserCall(
      { endpoint: 'https://mcp.example.test', keyPath },
      {
        service: 'krowdit',
        endpoint: 'https://mcp.example.test',
        tool: 'desktop_browser_action',
        input: { action: 'submit_upload', selector: '#submit', url: 'https://example.com/upload' },
        turnId: 'turn-1',
      },
    );
    const auth = result.nod_auth as { payload: string };
    const claim = JSON.parse(Buffer.from(auth.payload, 'base64url').toString());
    assert.deepEqual(claim.args, {
      action: 'submit_upload',
      selector: '#submit',
      url: 'https://example.com/upload',
    });
    assert.equal(claim.turnId, 'turn-1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('desktop upload auto-authorization requires an owner message, not a general rule or read verdict', async () => {
  const { requireUploadOwnerMessage } = await import('../src/server/desktop-bridge.ts');
  assert.deepEqual(requireUploadOwnerMessage({ confirm: false, basis: { kind: 'read' } }), {
    confirm: true,
    reason: 'unrequested',
  });
  assert.deepEqual(
    requireUploadOwnerMessage({ confirm: false, basis: { kind: 'rule', quote: 'general rule' } }),
    { confirm: true, reason: 'unrequested' },
  );
  const approved = {
    confirm: false as const,
    basis: { kind: 'message' as const, messageId: 'owner-message', quote: 'Upload the file' },
  };
  assert.deepEqual(requireUploadOwnerMessage(approved), approved);
  const denied = { confirm: true as const, reason: 'rule' as const };
  assert.deepEqual(requireUploadOwnerMessage(denied), denied);
});
