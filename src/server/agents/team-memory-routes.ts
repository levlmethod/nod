import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createTeamMemory } from './team-memory.ts';

const value = z.object({ text: z.string().trim().min(1).max(4000) }).strict();
const id = z.object({ id: z.uuid() }).strict();
const scoped = z.object({ scope: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), id: z.uuid() }).strict();

export function registerTeamMemoryRoutes(
  app: FastifyInstance,
  memory: ReturnType<typeof createTeamMemory>,
  source: (id: string) => Promise<string | undefined>,
) {
  app.get('/api/team-memory', async () => ({ entries: await memory.review() }));
  app.get('/api/team-memory/sources/:id', async (request, reply) => {
    const found = await source(id.parse(request.params).id);
    if (found === undefined)
      return reply.code(404).send({ error: 'The source turn is no longer available.' });
    return { text: found };
  });
  app.post('/api/team-memory/preferences', (request) =>
    memory.savePreference(value.parse(request.body).text),
  );
  app.post('/api/team-memory/skills/:id/approve', (request) =>
    memory.approveSkill(id.parse(request.params).id, value.parse(request.body).text),
  );
  app.patch('/api/team-memory/:scope/:id', (request) => {
    const params = scoped.parse(request.params);
    return memory.edit(params.scope, params.id, value.parse(request.body).text);
  });
  app.delete('/api/team-memory/:scope/:id', async (request) => {
    const params = scoped.parse(request.params);
    await memory.forget(params.scope, params.id);
    return { ok: true };
  });
}
