import type { FastifyInstance } from 'fastify';
import type { HealthBestsResponse, HealthHighlightsResponse, HealthTrendsResponse } from '@cadence/shared';
import { buildBests } from './bests';
import { buildHighlights } from './findings';
import { buildTrends } from './trends';

/** Trends (90 against 365 days), highlights and health bests: computed on read, anchored on the latest data. */
export function registerTrendsRoutes(app: FastifyInstance) {
  app.get('/trends', async (req): Promise<HealthTrendsResponse> => buildTrends(app.db, req.athleteId));
  app.get('/highlights', async (req): Promise<HealthHighlightsResponse> => buildHighlights(app.db, req.athleteId));
  app.get('/bests', async (req): Promise<HealthBestsResponse> => buildBests(app.db, req.athleteId));
}
