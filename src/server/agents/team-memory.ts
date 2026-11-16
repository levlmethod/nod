import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { ObjectStoreConflict, type PrivateObjectStore } from '../../ports/object-storage.ts';
import { maxBytes as personalMaxBytes, parse, render, unsafe } from '../memory-tree.ts';

const key = 'memory/team-memory.json';
const maxBytes = 1024 * 1024;
const text = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((value) => !unsafe(value), {
    message: 'Memory cannot contain a password, access key, or card number.',
  });
const client = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/)
  .refine((value) => value !== 'shared');
const entry = z.object({
  id: z.uuid(),
  text,
  source: text,
  scope: z.string(),
  kind: z.enum(['note', 'preference', 'skill']),
  approved: z.boolean(),
});
type Entry = z.infer<typeof entry>;
const document = z.object({ entries: z.array(entry) }).strict();

export async function findClientResults(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  scope: string,
  query: string,
) {
  client.parse(scope);
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 8);
  const result = await pool.query<{
    id: string;
    title: string;
    result: string;
    truncated: boolean;
  }>(
    `SELECT t.id,t.title,left(c.result::text,16000) AS result,
       length(c.result::text)>16000 AS truncated
     FROM agent_cards c JOIN tasks t ON t.id=c.task_id AND t.owner_id=c.owner_id
     WHERE c.owner_id=$1 AND c.client=$2 AND t.state='done' AND c.result IS NOT NULL
       AND (cardinality($3::text[])=0 OR EXISTS (
         SELECT 1 FROM unnest($3::text[]) term
         WHERE strpos(lower(t.title),term)>0 OR strpos(lower(c.result::text),term)>0
       ))
     ORDER BY t.created_at DESC,t.id DESC LIMIT 10`,
    [ownerId, scope, terms],
  );
  return result.rows;
}

export async function lockTeamMemorySettings(client: PoolClient, ownerId: string) {
  await client.query(
    `INSERT INTO private_objects(owner_id,object_key,version,bytes) VALUES($1,'memory/MEMORY.md',$2,$3)
     ON CONFLICT(owner_id,object_key) DO NOTHING`,
    [ownerId, randomUUID(), render(parse())],
  );
  const result = await client.query(
    `SELECT CASE WHEN octet_length(bytes)<=$2 THEN bytes ELSE NULL END AS bytes
     FROM private_objects WHERE owner_id=$1 AND object_key='memory/MEMORY.md' FOR UPDATE`,
    [ownerId, personalMaxBytes],
  );
  if (!Buffer.isBuffer(result.rows[0]?.bytes))
    throw new Error('Memory settings are unavailable; try again.');
  const settings = parse(result.rows[0].bytes);
  return { enabled: settings.enabled, sensitive: settings.sensitive };
}

export async function saveTeamMemory<T>(input: {
  text: string;
  saving: boolean;
  sensitive: boolean;
  classify(): Promise<unknown>;
  write(): Promise<T>;
}): Promise<T> {
  text.parse(input.text);
  if (!input.saving) throw new Error('Saving new notes is turned off.');
  if (!z.object({ safe: z.literal(true) }).safeParse(await input.classify()).success)
    throw new Error(
      'This memory may contain a secret or disallowed sensitive detail; it was not saved.',
    );
  return input.write();
}

export function createTeamMemory(store: PrivateObjectStore) {
  async function load() {
    const saved = await store.read(key, maxBytes);
    const data = saved
      ? document.parse(JSON.parse(Buffer.from(saved.bytes).toString('utf8')))
      : { entries: [] };
    return { data, version: saved?.version ?? null };
  }
  async function edit<T>(update: (entries: Entry[]) => T): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const { data, version } = await load();
      const result = update(data.entries);
      const bytes = Buffer.from(JSON.stringify(data));
      if (bytes.length > maxBytes)
        throw new Error('Team memory is full. Remove an entry before saving.');
      try {
        await store.write(key, bytes, { expectedVersion: version });
        return result;
      } catch (error) {
        if (!(error instanceof ObjectStoreConflict) || attempt >= 2) throw error;
      }
    }
  }
  const save = (
    scope: string,
    kind: Entry['kind'],
    value: string,
    source: string,
    approved: boolean,
  ) =>
    edit((entries) => {
      const row = entry.parse({ id: randomUUID(), text: value, source, scope, kind, approved });
      entries.push(row);
      return row;
    });
  return {
    saveClient: (scope: string, value: string, source: string) =>
      save(client.parse(scope), 'note', value, source, true),
    savePreference: (value: string) => save('shared', 'preference', value, 'owner', true),
    proposeSkill: (value: string, source: string, scope: string) =>
      save(client.parse(scope), 'skill', value, source, false),
    async forClient(scope: string) {
      client.parse(scope);
      const { data } = await load();
      return {
        notes: data.entries.filter((row) => row.scope === scope && row.kind === 'note'),
        preferences: data.entries.filter(
          (row) => row.scope === 'shared' && row.kind === 'preference',
        ),
        skills: data.entries
          .filter((row) => row.kind === 'skill' && row.approved)
          .map(({ id, text }) => ({ id, text })),
      };
    },
    async review() {
      return (await load()).data.entries;
    },
    approveSkill: (id: string, value: string) =>
      edit((entries) => {
        const row = entries.find(
          (item) => item.id === id && item.kind === 'skill' && !item.approved,
        );
        if (!row) throw new Error('The proposed skill was not found or has already been reviewed.');
        row.text = text.parse(value);
        row.approved = true;
        return row;
      }),
    edit: (scope: string, id: string, value: string) =>
      edit((entries) => {
        const row = entries.find((item) => item.id === id && item.scope === scope);
        if (!row) throw new Error('The memory entry was not found in this scope.');
        row.text = text.parse(value);
        return row;
      }),
    forget: (scope: string, id: string) =>
      edit((entries) => {
        const index = entries.findIndex((item) => item.id === id && item.scope === scope);
        if (index < 0) throw new Error('The memory entry was not found in this scope.');
        entries.splice(index, 1);
      }),
  };
}
