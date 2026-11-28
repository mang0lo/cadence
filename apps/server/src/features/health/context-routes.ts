import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { HealthContext } from '@cadence/shared';
import { buildHealthContext } from './context';

const contextQuery = z.object({ workoutId: z.coerce.number().int().positive() });

export function registerContextRoutes(app: FastifyInstance): void {
  // Readiness, sleep and recovery around one workout: the mornings before and after it (the activity page's Body card)
  app.get('/context', async (req): Promise<HealthContext> => {
    const q = contextQuery.parse(req.query);
    return buildHealthContext(app.db, req.athleteId, q.workoutId);
  });
}
