import type { ActivePage } from './types/bizguard';

const privatePages = {
  input: 'Business Inputs',
  insights: 'Future Insights',
  analytics: 'Business Analytics',
  forecast: 'Predictive Analytics',
  'business-recommendations': 'Business Recommendations',
  explanations: 'Explainability',
  'executive-report': 'Executive Report',
} satisfies Partial<Record<ActivePage, string>>;

type PrivatePage = keyof typeof privatePages;
type Mode = 'demonstration' | 'research';
export type WorkspaceRoute = { page: ActivePage; mode: Mode; next?: PrivatePage };

const pages = new Set<ActivePage>([
  'landing', 'login', 'signup', 'dashboard', 'prediction', 'shap', 'recommendations', 'reports', 'diagnostics',
  ...Object.keys(privatePages) as PrivatePage[],
]);

export function isPrivatePage(page: string | null | undefined): page is PrivatePage {
  return typeof page === 'string' && Object.prototype.hasOwnProperty.call(privatePages, page);
}

export function authDestination(route: WorkspaceRoute) {
  return route.next ? privatePages[route.next] : route.mode === 'research' ? 'Research Workspace' : 'Business Inputs';
}

export function readRoute(url: URL): WorkspaceRoute {
  const view = url.searchParams.get('view') as ActivePage | null;
  const mode = url.searchParams.get('mode') === 'research' && view !== 'input' ? 'research' : 'demonstration';
  let page = view && pages.has(view) ? view : 'landing';
  if (mode === 'research' && !isPrivatePage(page) && page !== 'login' && page !== 'signup') page = 'landing';
  const next = url.searchParams.get('next');
  return { page, mode, ...((page === 'login' || page === 'signup') && isPrivatePage(next) ? { next } : {}) };
}

export function routeURL(current: URL, route: WorkspaceRoute) {
  const url = new URL(current);
  if (route.page === 'landing') url.searchParams.delete('view');
  else url.searchParams.set('view', route.page);
  if (route.mode === 'demonstration') url.searchParams.delete('mode');
  else url.searchParams.set('mode', route.mode);
  if (route.next) url.searchParams.set('next', route.next);
  else url.searchParams.delete('next');
  const previous = readRoute(current);
  if (previous.page !== route.page || previous.mode !== route.mode) url.hash = '';
  return url;
}
