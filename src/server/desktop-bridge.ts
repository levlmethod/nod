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

const desktopPage = z.object({ url: z.url(), title: z.string(), text: z.string() });
export const desktopActionReview = z.object({
  effect: z.enum(['prepare', 'publish', 'unknown']),
  ticket: z.uuid(),
  control: z.string().max(180),
  website: z.url({ protocol: /^https$/ }),
  page: z.string().max(2048),
  title: z.string().max(180),
  details: z.array(z.tuple([z.string().max(100), z.string().max(1000), z.boolean()])).max(15),
});
export const desktopActionPermit = desktopActionReview.pick({ ticket: true }).extend({
  effect: z.enum(['prepare', 'publish']),
});
export type DesktopReviewDispatch = 'inspect' | 'direct' | z.infer<typeof desktopActionPermit>;

export function readDesktopActionReview(result: unknown) {
  const envelope = z
    .object({
      content: z.tuple([z.object({ type: z.literal('text'), text: z.string() })]),
      isError: z.literal(false).optional(),
    })
    .safeParse(result);
  if (!envelope.success)
    throw new Error('The desktop browser could not verify this control. Read the page again.');
  try {
    return desktopActionReview.parse(JSON.parse(envelope.data.content[0].text));
  } catch {
    throw new Error(
      'The desktop browser could not verify this control. Read the page again and report the blocker if it persists.',
    );
  }
}

export function compactTaboolaSettings(result: unknown, configuredUrls: string[]) {
  const envelope = z
    .object({
      content: z.tuple([z.object({ type: z.literal('text'), text: z.string() })]),
      isError: z.literal(false).optional(),
    })
    .safeParse(result);
  if (!envelope.success) return result;
  let data: unknown;
  try {
    data = JSON.parse(envelope.data.content[0].text);
  } catch {
    return result;
  }
  const parsed = desktopPage.safeParse(data);
  if (!parsed.success) return result;
  const page = new URL(parsed.data.url);
  const configured = configuredUrls.find((value) => {
    const target = URL.parse(value);
    return (
      target &&
      target.origin === 'https://ads.realizeperformance.com' &&
      page.origin === target.origin &&
      /^\/campaigns\/campaign\/edit\/[a-z0-9-]+\/\d+$/.test(target.pathname) &&
      page.pathname === target.pathname &&
      page.searchParams.get('accountId') === target.searchParams.get('accountId')
    );
  });
  if (!configured) return result;
  const lines = parsed.data.text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const observed = new Set<string>();
  for (const [index, line] of lines.entries()) {
    if (
      !/A\/B Testing|ad delivery method|daily budget|lifetime spending limit|end date|eligib|minimum|maxim|number of ads|creative limit/i.test(
        line,
      )
    )
      continue;
    for (const nearby of lines.slice(Math.max(0, index - 1), index + 3))
      observed.add(nearby.slice(0, 300));
  }
  const excerpt = {
    url: configured,
    title: parsed.data.title.slice(0, 200),
    text: [...observed].join('\n').slice(0, 4800),
    scope: 'Visible settings excerpt. Omitted fields and limits are unverified.',
  };
  return { content: [{ type: 'text', text: JSON.stringify(excerpt) }] };
}

export async function desktopBrowserCall(
  config: { endpoint: string; keyPath: string },
  call: {
    service: string;
    endpoint: string;
    tool: string;
    input: Record<string, unknown>;
    turnId: string;
    review?: DesktopReviewDispatch;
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
  if (call.review && (operation !== 'action' || call.input.action === 'submit_upload'))
    throw new Error('Invalid desktop review operation.');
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
      ...(call.review
        ? {
            review:
              typeof call.review === 'string'
                ? call.review
                : desktopActionPermit.parse(call.review),
          }
        : {}),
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
