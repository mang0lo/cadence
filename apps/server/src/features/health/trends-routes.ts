import type { FastifyInstance } from 'fastify';
import type { HealthTrendsResponse } from '@cadence/shared';
import { buildTrends } from './trends';

/** Trends (90 against 365 days), highlights and health bests: computed on read, anchored on the latest data. */
export function registerTrendsRoutes(app: FastifyInstance) {
  app.get('/trends', async (req): Promise<HealthTrendsResponse> => buildTrends(app.db, req.athleteId));
}
