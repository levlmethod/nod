import type { TrustBasis } from './trust-basis.ts';
import type { TrustReason } from './trust.ts';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';

const operations = {
  open: z.object({ url: z.url({ protocol: /^https$/ }).max(2048) }).strict(),
  read: z.object({}).strict(),
  screenshot: z.object({}).strict(),
  close: z.object({}).strict(),
  files: z.object({}).strict(),
  upload: z
    .object({
      name: z.string().min(1).max(255),
      selector: z.string().min(1).max(1000),
      url: z.url({ protocol: /^https$/ }).max(2048),
    })
    .strict(),
  action: z
    .object({
      action: z.enum(['click', 'fill', 'select', 'scroll', 'press', 'submit_upload']),
      selector: z.string().max(1000).optional(),
      text: z.string().max(500).optional(),
      value: z.string().max(2000).optional(),
      url: z
        .url({ protocol: /^https$/ })
        .max(2048)
        .optional(),
    })
    .strict(),
};

export async function desktopBrowserCall(
  config: { endpoint: string; keyPath: string },
  call: {
    service: string;
    endpoint: string;
    tool: string;
    input: Record<string, unknown>;
    turnId: string;
  },
) {
  if (call.service !== 'krowdit' || call.endpoint !== config.endpoint)
    throw new Error('The Nod desktop browser connection does not match its configured MCP.');
  if (!call.turnId || call.turnId.length > 200) throw new Error('A running Nod turn is required.');
  const operation = call.tool.replace(/^desktop_browser_/, '') as keyof typeof operations;
  if (!call.tool.startsWith('desktop_browser_') || !Object.hasOwn(operations, operation))
    throw new Error('Invalid desktop browser operation.');
  const parsed = operations[operation].safeParse(call.input);
  if (!parsed.success) throw new Error('Invalid desktop browser arguments.');
  const file = await open(config.keyPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let key: Buffer;
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      (stat.mode & 0o077) !== 0 ||
      (process.getuid && stat.uid !== process.getuid()) ||
      stat.size > 128
    )
      throw new Error('Nod desktop browser key permissions are invalid.');
    const contents = (await file.readFile('utf8')).trim();
    if (!/^[a-f0-9]{64}$/.test(contents)) throw new Error('Nod desktop browser key is invalid.');
    key = Buffer.from(contents, 'hex');
  } finally {
    await file.close();
  }
  const payload = Buffer.from(
    JSON.stringify({
      turnId: call.turnId,
      issuedAt: Date.now(),
      nonce: randomBytes(24).toString('base64url'),
      operation,
      args: parsed.data,
    }),
  ).toString('base64url');
  return {
    ...parsed.data,
    nod_auth: { payload, signature: createHmac('sha256', key).update(payload).digest('hex') },
  };
}

export function requireUploadOwnerMessage(
  verdict:
    | { confirm: false; basis: TrustBasis; chatRevision?: string }
    | { confirm: true; reason: TrustReason; chatRevision?: string },
):
  | { confirm: false; basis: TrustBasis; chatRevision?: string }
  | { confirm: true; reason: TrustReason; chatRevision?: string } {
  if (verdict.confirm || verdict.basis.kind === 'message') return verdict;
  return {
    confirm: true,
    reason: 'unrequested',
    ...(verdict.chatRevision ? { chatRevision: verdict.chatRevision } : {}),
  };
}
