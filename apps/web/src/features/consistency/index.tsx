import { lazy } from 'react';
import { CalendarCheck, CalendarRange, Target, Trophy, Sparkles } from 'lucide-react';
import type { FeatureModule } from '../types';
import { messages } from './messages';

const yearPage = () => import('./pages/YearInReviewPage').then((m) => ({ Component: m.default }));
const reviewPage = () => import('./pages/PeriodReviewPage').then((m) => ({ Component: m.default }));
const widgets = () => import('./widgets');

/**
 * "consistency" feature (web): consistency calendar & streaks, goals, trophies (each with what counts for it), week /
 * month and year in review.
 * Dashboard widgets (ReviewWidget, StreakWidget, GoalsWidget, CalendarWidget) live in ./widgets.tsx and are lazy-loaded.
 */
const feature: FeatureModule = {
  name: 'consistency',
  messages,
  routes: [
    { path: 'consistency', lazy: () => import('./pages/ConsistencyPage').then((m) => ({ Component: m.default })) },
    { path: 'goals', lazy: () => import('./pages/GoalsPage').then((m) => ({ Component: m.default })) },
    { path: 'trophies', lazy: () => import('./pages/TrophiesPage').then((m) => ({ Component: m.default })) },
    { path: 'trophies/:key', lazy: () => import('./pages/TrophyPage').then((m) => ({ Component: m.default })) },
    { path: 'year', lazy: yearPage },
    { path: 'year/:year', lazy: yearPage },
    { path: 'review', lazy: reviewPage },
    { path: 'review/:period', lazy: reviewPage },
    { path: 'review/:period/:key', lazy: reviewPage },
  ],
  nav: [
    { path: '/consistency', labelKey: 'consistency.nav.consistency', icon: CalendarCheck, group: 'habits', order: 0 },
    { path: '/goals', labelKey: 'consistency.nav.goals', icon: Target, group: 'habits', order: 10 },
    { path: '/trophies', labelKey: 'consistency.nav.trophies', icon: Trophy, group: 'habits', order: 20 },
    { path: '/review', labelKey: 'consistency.nav.review', icon: CalendarRange, group: 'habits', order: 25 },
    { path: '/year', labelKey: 'consistency.nav.year', icon: Sparkles, group: 'habits', order: 30 },
  ],
  widgets: [
    // only on the first day of a week and on the 1st of a month (renders nothing on other days)
    { id: 'review', order: 5, component: () => widgets().then((m) => m.ReviewWidget) },
    { id: 'streak', order: 50, component: () => widgets().then((m) => m.StreakWidget) },
    { id: 'goals', order: 60, component: () => widgets().then((m) => m.GoalsWidget) },
    { id: 'calendar', order: 70, component: () => widgets().then((m) => m.CalendarWidget) },
  ],
  whatsNew: lazy(() => import('./components/WhatsNewTrophies')),
};

export default feature;
