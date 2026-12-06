/** The do-not-call list (docs/sales-calls.md → "The do-not-call list"). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api-client";

export interface DoNotCallEntry {
  id: string;
  phone: string;
  contactName: string | null;
  contactId: string | null;
  how: string;
  note: string | null;
  addedAt: string;
  expiresAt: string;
}

export interface RemovedDoNotCallEntry {
  id: string;
  phone: string;
  contactName: string | null;
  removedAt: string;
  removedBy: string | null;
  reason: string | null;
}

export interface DoNotCallList {
  entries: DoNotCallEntry[];
  removed: RemovedDoNotCallEntry[];
}

const path = (orgId: string, companyId: string) => `/api/organizations/${orgId}/companies/${companyId}/do-not-call`;
const key = (orgId: string, companyId: string | null) => ["do-not-call", orgId, companyId ?? ""] as const;

export function useDoNotCallList(orgId: string, companyId: string | null) {
  return useQuery<DoNotCallList>({
    queryKey: key(orgId, companyId),
    queryFn: () => apiFetch(path(orgId, companyId as string)),
    enabled: Boolean(orgId && companyId),
  });
}

export function useAddDoNotCall(orgId: string, companyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { phone: string; note: string | null }) => apiFetch<DoNotCallList>(path(orgId, companyId as string), { method: "POST", body: JSON.stringify(input) }),
    onSuccess: (data) => {
      qc.setQueryData(key(orgId, companyId), data);
      void qc.invalidateQueries({ queryKey: ["crm", "contact"] });
    },
  });
}

export function useRemoveDoNotCall(orgId: string, companyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; reason: string }) => apiFetch<DoNotCallList>(path(orgId, companyId as string), { method: "DELETE", body: JSON.stringify(input) }),
    onSuccess: (data) => {
      qc.setQueryData(key(orgId, companyId), data);
      void qc.invalidateQueries({ queryKey: ["crm", "contact"] });
    },
  });
}
