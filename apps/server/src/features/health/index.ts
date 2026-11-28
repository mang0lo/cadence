import type { Feature } from '../types';
import { healthMigrations } from './migrations';
import { ecgStep } from './ecg-routes';
import { recordSourcesStep } from './record-sources';
import healthRoutes from './routes';
import { sleepStep } from './sleep';
import { healthWhatsNew } from './whats-new';

/**
 * "health" feature module (server side).
 * - migrations: ids start with 'health_'
 * - routes: mounted under /api/health (see routes.ts)
 * - deriveSteps: run in the import worker after core derivation (ids start with 'health.')
 * - whatsNew: new health bests and the highlights after an import that brought Apple Health records
 */
const feature: Feature = {
  name: 'health',
  migrations: healthMigrations,
  deriveSteps: [sleepStep, ecgStep, recordSourcesStep],
  routes: healthRoutes,
  whatsNew: healthWhatsNew,
};

export default feature;
