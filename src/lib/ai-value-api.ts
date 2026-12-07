/** "What your AI did" (docs/ai-value.md). */
import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api-client";

export type AiValuePeriod = 7 | 30 | 90;

export interface AiValue {
  days: AiValuePeriod;
  from: string;
  to: string;
  calls: { answered: number; afterHours: number; minutes: number; emergencies: number };
  texts: { sent: number; conversations: number };
  quotes: { sent: number; sentCents: number; approved: number; approvedCents: number; deposits: number; depositCents: number };
  jobsBooked: { count: number; cents: number };
  outbound: { placed: number; reached: number; booked: number };
  ownerQuestions: { asked: number; answered: number };
  workWonCents: number;
  phoneMinutes: number;
}

export function useAiValue(orgId: string, companyId: string | null, days: AiValuePeriod) {
  return useQuery<AiValue>({
    queryKey: ["ai-value", orgId, companyId ?? "", days],
    queryFn: () => apiFetch(`/api/organizations/${orgId}/companies/${companyId}/ai-value?days=${days}`),
    enabled: Boolean(orgId && companyId),
    staleTime: 60_000,
  });
}
