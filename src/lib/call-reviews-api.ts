/** "Calls to review" (docs/call-reviews.md). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api-client";

export interface FlaggedCall {
  id: string;
  callId: string;
  when: string;
  caller: string;
  contactId: string | null;
  score: number;
  verdict: "needs_attention" | "bad";
  outcome: string | null;
  summary: string | null;
  issues: Array<{ kind: string; what: string; quote: string | null }>;
  fix: string | null;
}

export interface CallReviewsView {
  week: { reviewed: number; average: number | null; flagged: number };
  flagged: FlaggedCall[];
}

const path = (orgId: string, companyId: string) => `/api/organizations/${orgId}/companies/${companyId}/call-reviews`;
const key = (orgId: string, companyId: string | null) => ["call-reviews", orgId, companyId ?? ""] as const;

export function useCallReviews(orgId: string, companyId: string | null) {
  return useQuery<CallReviewsView>({ queryKey: key(orgId, companyId), queryFn: () => apiFetch(path(orgId, companyId as string)), enabled: Boolean(orgId && companyId), staleTime: 60_000 });
}

export function useCallTranscript(orgId: string, companyId: string | null, reviewId: string | null) {
  return useQuery<{ lines: string[] }>({
    queryKey: [...key(orgId, companyId), "transcript", reviewId ?? ""],
    queryFn: () => apiFetch(`${path(orgId, companyId as string)}?transcript=${reviewId}`),
    enabled: Boolean(orgId && companyId && reviewId),
  });
}

export function useDismissCallReview(orgId: string, companyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<CallReviewsView>(path(orgId, companyId as string), { method: "PATCH", body: JSON.stringify({ id }) }),
    onSuccess: (data) => qc.setQueryData(key(orgId, companyId), data),
  });
}
