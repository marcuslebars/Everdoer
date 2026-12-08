import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";

import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";
import { apiFetch } from "@/lib/api-client";
import { AiFrontDeskSectionCard, type AiFrontDeskSectionProps } from "@/components/settings/AiFrontDeskSettings";

/**
 * Settings → AI front desk → Outreach (docs/outreach.md). PILOT: a company that is not on the
 * server's pilot list gets nothing here — no card, no loading state, no error — so nothing
 * changes for it. A listed company gets the one switch. Self-contained (own query + mutation).
 */

export interface OutreachView {
  companyId: string;
  available: boolean;
  settings: { enabled: boolean };
  canManage?: boolean;
}

const path = (orgId: string, companyId: string) => `/api/organizations/${orgId}/companies/${companyId}/ai-settings/outreach`;

export function OutreachSettingsSection({ orgId, companyId, canManage }: AiFrontDeskSectionProps) {
  const qc = useQueryClient();
  const queryKey = ["outreach-settings", orgId, companyId];
  const { data } = useQuery({
    queryKey,
    queryFn: () => apiFetch<OutreachView>(path(orgId, companyId)),
    enabled: Boolean(orgId && companyId),
    staleTime: 60_000,
  });
  const update = useMutation({
    mutationFn: (patch: { enabled: boolean }) => apiFetch<OutreachView>(path(orgId, companyId), { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: (view) => {
      qc.setQueryData(queryKey, view);
      toast.success("Saved");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save"),
  });

  // Loading, a failed request and a company off the pilot list all render nothing.
  if (!data?.available) return null;

  const s = data.settings;
  return (
    <AiFrontDeskSectionCard
      icon={<Send className="w-4 h-4" />}
      title="Outreach"
      description="Emails businesses that publish an address on their own site, a few at a time, and only the batches you approve by text. Interested replies come to you as leads."
      aside={
        <label className={cn("flex items-center gap-2", canManage ? "cursor-pointer" : "cursor-default")}>
          <input type="checkbox" checked={s.enabled} disabled={!canManage || update.isPending} onChange={(e) => update.mutate({ enabled: e.target.checked })} className="accent-primary w-4 h-4" aria-label="Outreach on" />
          <span className="text-sm font-medium text-foreground">{s.enabled ? "On" : "Off"}</span>
        </label>
      }
    >
      <p className="text-sm text-muted-foreground">Pilot. Nothing is emailed until you approve a batch by text.</p>
    </AiFrontDeskSectionCard>
  );
}
