/** "Calls to review" on Your AI (components/your-ai/CallReviewsCard.tsx). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiFetch: (...a: unknown[]) => api.fetch(...a),
}));

import { CallReviewsCard } from "@/components/your-ai/CallReviewsCard";

const view = {
  week: { reviewed: 12, average: 4.4, flagged: 1 },
  flagged: [
    { id: "11111111-1111-4111-8111-111111111111", callId: "c1", when: "2026-12-05T15:00:00Z", caller: "Dana Lee", contactId: "ct-1", score: 2, verdict: "bad", outcome: "quoted", summary: "Dana asked for a wrap price.", issues: [{ kind: "made_up", what: "Quoted $300 with no quote.", quote: "It's $300" }], fix: "Use the quote tool before any price." },
  ],
};

function wrap(canManage = true) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CallReviewsCard orgId="org-1" companyId="co-1" canManage={canManage} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.fetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return { ...view, flagged: [] };
    if (path.includes("?transcript=")) return { lines: ["Agent: Hi", "Caller: How much?", "Agent: It's $300."] };
    return view;
  });
});

describe("CallReviewsCard", () => {
  it("shows the week's score, what went wrong, the fix, and the call", async () => {
    wrap();
    await waitFor(() => expect(screen.getByText("Dana Lee")).toBeInTheDocument());
    expect(screen.getByText(/This week: 12 calls checked, average 4.4\/5/)).toBeInTheDocument();
    expect(screen.getByText("2/5")).toBeInTheDocument();
    expect(screen.getByText(/Quoted \$300 with no quote/)).toBeInTheDocument();
    expect(screen.getByText(/Use the quote tool before any price/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /read the call/i }));
    await waitFor(() => expect(screen.getByText(/Caller: How much\?/)).toBeInTheDocument());
  });

  it("marks a call reviewed (owners and admins only)", async () => {
    wrap();
    fireEvent.click(await screen.findByRole("button", { name: /mark reviewed/i }));
    await waitFor(() => expect(api.fetch).toHaveBeenCalledWith("/api/organizations/org-1/companies/co-1/call-reviews", { method: "PATCH", body: JSON.stringify({ id: view.flagged[0].id }) }));
    await waitFor(() => expect(screen.getByText(/Nothing to look at/)).toBeInTheDocument());
  });

  it("members can read but not mark", async () => {
    wrap(false);
    await waitFor(() => expect(screen.getByText("Dana Lee")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /mark reviewed/i })).not.toBeInTheDocument();
  });
});
