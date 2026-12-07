/** "What your AI did" card (components/your-ai/AiValueCard.tsx): the numbers and the period switch. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiFetch: (...a: unknown[]) => api.fetch(...a),
}));

import { AiValueCard } from "@/components/your-ai/AiValueCard";

const value = (days: number) => ({
  days,
  from: "2026-11-06T17:00:00Z",
  to: "2026-12-06T17:00:00Z",
  calls: { answered: 42, afterHours: 18, minutes: 95, emergencies: 2 },
  texts: { sent: 30, conversations: 12 },
  quotes: { sent: 9, sentCents: 1_200_000, approved: 4, approvedCents: 480_000, deposits: 3, depositCents: 90_000 },
  jobsBooked: { count: 5, cents: 320_000 },
  outbound: { placed: 0, reached: 0, booked: 0 },
  ownerQuestions: { asked: 3, answered: 2 },
  workWonCents: 520_000,
  phoneMinutes: 95,
});

beforeEach(() => {
  api.fetch.mockReset().mockImplementation(async (path: string) => value(Number(new URL(path, "http://x").searchParams.get("days"))));
});

describe("AiValueCard", () => {
  it("shows the work won, the counts, and switches period", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AiValueCard orgId="org-1" companyId="co-1" assistantName="Marina" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText("$5,200")).toBeInTheDocument());
    expect(screen.getByText("What Marina did for you")).toBeInTheDocument();
    expect(screen.getByText("In the last 30 days Marina answered 42 calls (18 after hours), sent 9 quotes and booked 5 jobs, winning $5,200 of work.")).toBeInTheDocument();
    expect(screen.getByText("1 h 35 min")).toBeInTheDocument();
    expect(screen.getByText("Questions sent to you")).toBeInTheDocument();
    // No outbound calls in the period: that tile stays out.
    expect(screen.queryByText("Calls it made")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(api.fetch).toHaveBeenCalledWith("/api/organizations/org-1/companies/co-1/ai-value?days=7"));
  });
});
