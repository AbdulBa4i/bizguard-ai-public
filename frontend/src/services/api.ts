import {
  BusinessInput,
  AnalysisResult,
  PresetBusiness,
  ScenarioSimulationRequest,
  ScenarioSimulationResponse,
  ModelMetrics
} from '../types/bizguard';
import type { AnalyticsFilters, TransactionAnalytics } from '../types/transactionAnalytics';
import type { ForecastPreview, ForecastResult, ForecastSettings, ForecastVersion, Method } from '../types/salesForecast';
import type { RecommendationRun, RecommendationSettings, RecommendationSnapshot } from '../types/businessRecommendations';

const API_BASE = '/api';
export const SESSION_REJECTED_EVENT = 'bizguard:session-rejected';
let requestAccount: string | null = null;
let privateRequests = new AbortController();

export function setRequestAccount(account: string | null) {
  privateRequests.abort();
  privateRequests = new AbortController();
  requestAccount = account;
}

function requiresAccount(path: string) {
  return path.startsWith('/insights/') || path.startsWith('/transactions/') || path.startsWith('/explanations/') ||
    ['/predict', '/simulate', '/history', '/research/predict', '/research/history'].includes(path);
}

export const PRESET_PROFILES: PresetBusiness[] = [
  {
    id: 'preset_distressed_sme',
    title: 'Distressed Retailer (Critical Debt)',
    subtitle: 'High debt load, negative cash flow, falling sales',
    tag: 'SYNTHETIC EXAMPLE',
    description: 'A traditional mid-size retailer struggling with high leverage, excess inventory carrying costs, and declining revenue growth.',
    data: {
      company_name: 'Apex Retail Solutions Ltd.',
      industry: 'Retail & Distribution',
      revenue: 4200000,
      operating_expenses: 4550000,
      net_profit: -350000,
      total_assets: 3800000,
      total_liabilities: 3200000,
      total_debt: 2600000,
      operating_cash_flow: -180000,
      working_capital: -120000,
      employee_count: 48,
      sales_growth_yoy: -14.5,
      inventory: 1450000,
      business_age: 6.5,
      ar_turnover: 5.2
    }
  },
  {
    id: 'preset_thriving_tech',
    title: 'Scaling Tech Enterprise (High Growth)',
    subtitle: 'Strong revenue growth, healthy margins, robust cash',
    tag: 'SYNTHETIC EXAMPLE',
    description: 'A B2B SaaS software provider with robust organic cash generation, low leverage, and accelerating recurring revenue.',
    data: {
      company_name: 'CloudMatrix Software Corp.',
      industry: 'B2B Software / SaaS',
      revenue: 14800000,
      operating_expenses: 11200000,
      net_profit: 3600000,
      total_assets: 18500000,
      total_liabilities: 4200000,
      total_debt: 1800000,
      operating_cash_flow: 3900000,
      working_capital: 6800000,
      employee_count: 85,
      sales_growth_yoy: 28.4,
      inventory: 80000,
      business_age: 5.0,
      ar_turnover: 11.5
    }
  },
  {
    id: 'preset_stable_mfg',
    title: 'Established Manufacturer (Moderate)',
    subtitle: 'Moderate leverage, stable profits, slow growth',
    tag: 'SYNTHETIC EXAMPLE',
    description: 'A traditional precision tooling manufacturer with good tangible assets but tight working capital margins.',
    data: {
      company_name: 'Precision Industrial Works',
      industry: 'Manufacturing & Engineering',
      revenue: 8500000,
      operating_expenses: 7900000,
      net_profit: 600000,
      total_assets: 9200000,
      total_liabilities: 5600000,
      total_debt: 3400000,
      operating_cash_flow: 520000,
      working_capital: 850000,
      employee_count: 92,
      sales_growth_yoy: 2.1,
      inventory: 2100000,
      business_age: 14.0,
      ar_turnover: 6.8
    }
  }
];

export async function request<T>(path: string, body?: unknown, expectedAccount?: string | null,
                                 headers?: Record<string, string>, format: 'json' | 'pdf' = 'json'): Promise<T> {
  const scope = requiresAccount(path) ? privateRequests.signal : null;
  if (scope && requestAccount === null) throw new Error('Sign in to use your private workspace.');
  const boundAccount = scope ? requestAccount : expectedAccount;
  const timeout = AbortSignal.timeout(15000);
  const csv = body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'include',
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'Content-Type': csv ? 'text/csv' : 'application/json' }),
        ...(boundAccount ? { 'X-BizGuard-Account': boundAccount } : {})
      },
      body: csv ? body : JSON.stringify(body),
      signal: scope ? AbortSignal.any([scope, timeout]) : timeout,
      cache: 'no-store'
    });
  } catch {
    if (scope?.aborted) throw new Error('The account session changed.');
    throw new Error('Cannot reach the analysis server. Check that the backend is running and try again.');
  }
  const isPdf = format === 'pdf' && response.ok && response.headers.get('content-type') === 'application/pdf';
  const payload = isPdf ? await response.blob() : await response.json().catch(() => ({}));
  if (scope?.aborted) throw new Error('The account session changed.');
  if (scope && response.status === 401) window.dispatchEvent(new Event(SESSION_REJECTED_EVENT));
  if (!response.ok) {
    const detail = payload.detail;
    const message = Array.isArray(detail) ? detail.map((item: any) => `${item.loc?.slice(1).join('.')}: ${item.msg}`).join('; ')
      : typeof detail === 'string' ? detail : `Request failed (${response.status}). Try again.`;
    throw new Error(message);
  }
  if (format === 'pdf' && !isPdf) throw new Error('The server did not return a PDF.');
  return payload as T;
}

export async function checkBackendHealth(): Promise<boolean> {
  try {
    const health = await request<{model_loaded: boolean; explainer_loaded: boolean}>('/health');
    return health.model_loaded && health.explainer_loaded;
  } catch { return false; }
}
export const predictBusinessRisk = (input: BusinessInput) => request<AnalysisResult>('/predict', input);
export type TransactionCsv = { columns: string[]; rows: string[][] };
export const previewTransactionCsv = (file: File) => request<TransactionCsv>('/transactions/csv-preview', file);
export type TransactionDataset = {
  id: string; name: string; imported_at: string; record_count: number; status: 'ready';
  business_id: string | null; business_name: string | null;
};
const datasetsPath = '/transactions/datasets';
export const saveTransactionDataset = (file: File, name: string, businessId: string) =>
  request<TransactionDataset>(datasetsPath, file, undefined, {
    'X-BizGuard-Dataset': encodeURIComponent(JSON.stringify({name, business_id: businessId || null})),
  });
export const listTransactionDatasets = (offset: number, limit: number) =>
  request<{items: TransactionDataset[]; total: number}>(`${datasetsPath}?offset=${offset}&limit=${limit}`);
export const getTransactionDataset = (id: string, offset: number, limit: number) =>
  request<TransactionCsv & {dataset: TransactionDataset}>(
    `${datasetsPath}/${encodeURIComponent(id)}?offset=${offset}&limit=${limit}`
  );
export const deleteTransactionDataset = (id: string) =>
  request<{deleted: boolean}>(`${datasetsPath}/${encodeURIComponent(id)}/delete`, {});
export const getTransactionAnalytics = (id: string, filters: AnalyticsFilters) =>
  request<TransactionAnalytics>(`${datasetsPath}/${encodeURIComponent(id)}/analytics`,
    Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== '')));
const forecastPath = (id: string) => `${datasetsPath}/${encodeURIComponent(id)}/forecasts`;
export const previewSalesForecast = (id: string, settings: ForecastSettings) =>
  request<ForecastPreview>(`${datasetsPath}/${encodeURIComponent(id)}/forecast-preview`, settings);
export const trainSalesForecast = (id: string, settings: ForecastSettings, method: Method | 'auto') =>
  request<ForecastResult>(forecastPath(id), { ...settings, method, confirm: true });
export const listSalesForecasts = (id: string, offset: number, limit: number) =>
  request<{ items: ForecastVersion[]; total: number }>(`${forecastPath(id)}?offset=${offset}&limit=${limit}`);
export const getSalesForecast = (id: string, version: string) =>
  request<ForecastResult>(`${forecastPath(id)}/${encodeURIComponent(version)}`);
export const deleteSalesForecast = (id: string, version: string) =>
  request<{ deleted: boolean }>(`${forecastPath(id)}/${encodeURIComponent(version)}/delete`, {});
const recommendationPath = (id: string) => `${datasetsPath}/${encodeURIComponent(id)}/recommendations`;
export const generateBusinessRecommendations = (id: string, settings: RecommendationSettings) =>
  request<RecommendationSnapshot>(recommendationPath(id), settings);
export const listBusinessRecommendations = (id: string, offset: number, limit: number) =>
  request<{ items: RecommendationRun[]; total: number }>(`${recommendationPath(id)}?offset=${offset}&limit=${limit}`);
export const getBusinessRecommendations = (id: string, run: string) =>
  request<RecommendationSnapshot>(`${recommendationPath(id)}/${encodeURIComponent(run)}`);
export const generateExecutiveReport = (id: string, selection: {
  start: string | null; end: string | null; sections: string[]; forecast_ids: string[];
  assessment_id: string | null; recommendation_id: string | null;
}) => request<Blob>(`${datasetsPath}/${encodeURIComponent(id)}/executive-report`, selection, undefined, undefined, 'pdf');
export const getDemoAnalysis = (id: string) => request<AnalysisResult>(`/demo/${id}`);
export const simulateScenario = (req: ScenarioSimulationRequest, demoId?: string) =>
  request<ScenarioSimulationResponse>(demoId ? `/demo/${demoId}/simulate` : '/simulate', req);
export const getPresetBusinesses = () => request<PresetBusiness[]>('/presets');
export const getAnalysisHistory = () => request<AnalysisResult[]>('/history');
export const getModelMetrics = () => request<ModelMetrics>('/model/metrics');
export interface Account { id: string; name: string; email: string; organization: string }
type SessionAccount = Account & {session_remaining_ms: number};
function changeSession<T>(change: () => Promise<T>): Promise<T> {
  // shortcut: older browsers fall back to session revalidation, without cross-tab write ordering.
  return navigator.locks ? navigator.locks.request('bizguard:session-cookie', change) : change();
}

export const signIn = (email: string, password: string) =>
  changeSession(() => request<Account>('/auth/login', {email, password}));
export const signUp = (name: string, email: string, password: string, organization: string) =>
  changeSession(() => request<Account>('/auth/signup', {name, email, password, organization}));
export const signOut = (account: string | null) =>
  changeSession(() => request('/auth/logout', {}, account));
export async function getCurrentUser(): Promise<SessionAccount | null> {
  const response = await fetch(`${API_BASE}/auth/me`, {
    credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(5000)
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Could not restore your session. Please try signing in.');
  return response.json();
}
