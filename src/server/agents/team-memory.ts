import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ObjectStoreConflict, type PrivateObjectStore } from '../../ports/object-storage.ts';

const key = 'memory/team-memory.json';
const maxBytes = 1024 * 1024;
const text = z.string().trim().min(1).max(4000);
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
