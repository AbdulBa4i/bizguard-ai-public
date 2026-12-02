import {request} from './api';
import type {BusinessCreate, InsightBusiness, Observation, ObservationInput, Readiness} from '../types/insights';

const businesses = '/insights/businesses';
const businessPath = (id: string) => `${businesses}/${encodeURIComponent(id)}`;
export const listInsightBusinesses = () => request<InsightBusiness[]>(businesses);
export const createInsightBusiness = (data: BusinessCreate) => request<InsightBusiness>(businesses, data);
export const getInsightBusiness = (id: string) => request<InsightBusiness>(businessPath(id));
export const listObservations = (id: string) => request<Observation[]>(`${businessPath(id)}/observations`);
export const addObservation = (id: string, data: ObservationInput) => request<Observation>(`${businessPath(id)}/observations`, data);
export const updateObservation = (id: string, observation: Observation, data: ObservationInput) =>
  request<Observation>(`${businessPath(id)}/observations/${encodeURIComponent(observation.id)}/update`, {...data, expected_revision: observation.revision});
export const getReadiness = (id: string) => request<Readiness>(`${businessPath(id)}/readiness`);
export const assessReadiness = (id: string) => request<Readiness>(`${businessPath(id)}/readiness`, {});
