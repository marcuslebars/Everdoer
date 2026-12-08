/** Settings → AI front desk → Outreach (pilot). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("@/lib/api-client", () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a), resolveApiUrl: (p: string) => p, ApiError: Error }));

import { OutreachSettingsSection, type OutreachView } from "@/components/settings/staff/OutreachSettingsSection";

const PATH = "/api/organizations/org-1/companies/co-1/ai-settings/outreach";
const view = (over: Partial<OutreachView> = {}): OutreachView => ({ companyId: "co-1", available: true, settings: { enabled: false }, ...over });

beforeEach(() => apiFetch.mockReset());

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("OutreachSettingsSection", () => {
  it("renders nothing for a company off the pilot list, while loading, and when the request fails", async () => {
    let resolve: (v: OutreachView) => void = () => {};
    apiFetch.mockImplementationOnce(() => new Promise<OutreachView>((r) => (resolve = r)));
    const pending = wrap(<OutreachSettingsSection orgId="org-1" companyId="co-1" companyName="Northshore Roofing" canManage />);
    expect(pending.container).toBeEmptyDOMElement();
    resolve(view({ available: false }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith(PATH));
    await new Promise((r) => setTimeout(r, 20));
    expect(pending.container).toBeEmptyDOMElement();
    pending.unmount();

    apiFetch.mockImplementationOnce(() => Promise.reject(new Error("nope")));
    const failed = wrap(<OutreachSettingsSection orgId="org-1" companyId="co-1" companyName="Northshore Roofing" canManage />);
    await new Promise((r) => setTimeout(r, 20));
    expect(failed.container).toBeEmptyDOMElement();
  });

  it("a pilot company gets the card and the switch; saving goes to its own route", async () => {
    apiFetch.mockImplementation((_p: string, init?: { method?: string }) => Promise.resolve(view({ settings: { enabled: init?.method === "PATCH" } })));
    wrap(<OutreachSettingsSection orgId="org-1" companyId="co-1" companyName="Northshore Roofing" canManage />);
    await waitFor(() => expect(screen.getByText("Outreach")).toBeInTheDocument());
    expect(screen.getByText("Pilot. Nothing is emailed until you approve a batch by text.")).toBeInTheDocument();
    const toggle = screen.getByLabelText("Outreach on") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(screen.getByText("Off")).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith(PATH, { method: "PATCH", body: JSON.stringify({ enabled: true }) }));
    await waitFor(() => expect(screen.getByText("On")).toBeInTheDocument());
  });

  it("a member sees the switch disabled", async () => {
    apiFetch.mockImplementation(() => Promise.resolve(view()));
    wrap(<OutreachSettingsSection orgId="org-1" companyId="co-1" companyName="Northshore Roofing" canManage={false} />);
    await waitFor(() => expect(screen.getByLabelText("Outreach on")).toBeDisabled());
  });
});
