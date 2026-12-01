'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

const LIVE = ['queued', 'running'];

/** Execution detail that polls while the run is in progress. */
export function useExecution(id: string | null | undefined) {
  return useQuery({
    queryKey: ['execution', id],
    queryFn: () => api.get(`/executions/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && LIVE.includes((q.state.data as any).status) ? 700 : false),
  });
}
