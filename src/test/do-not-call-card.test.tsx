/**
 * The do-not-call card on Your AI (components/your-ai/DoNotCallCard.tsx): lists numbers, adds one,
 * and takes one off only with a reason; members see it without the buttons.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiFetch: (...a: unknown[]) => api.fetch(...a),
}));

import { DoNotCallCard } from "@/components/your-ai/DoNotCallCard";

const list = {
  entries: [{ id: "d-1", phone: "(705) 555-0199", contactName: "Britney Lebars", contactId: "ct-9", how: "Asked on an AI call", note: null, addedAt: "2026-11-27T01:08:38Z", expiresAt: "2029-12-11T00:00:00Z" }],
  removed: [],
};

function wrap(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.fetch.mockReset().mockImplementation(async (_path: string, init?: RequestInit) => (init?.method ? { entries: [], removed: [] } : list));
});

describe("DoNotCallCard", () => {
  it("lists who's on it and how they got there", async () => {
    wrap(<DoNotCallCard orgId="org-1" companyId="co-1" canManage />);
    await waitFor(() => expect(screen.getByText("Britney Lebars")).toBeInTheDocument());
    expect(screen.getByText(/asked on an ai call/i)).toBeInTheDocument();
  });

  it("adds a number with a note", async () => {
    wrap(<DoNotCallCard orgId="org-1" companyId="co-1" canManage />);
    fireEvent.click(screen.getByRole("button", { name: /add a number/i }));
    const add = screen.getByRole("button", { name: /^add$/i });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: "(705) 555-0123" } });
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: "Asked by text" } });
    fireEvent.click(add);
    await waitFor(() =>
      expect(api.fetch).toHaveBeenCalledWith("/api/organizations/org-1/companies/co-1/do-not-call", { method: "POST", body: JSON.stringify({ phone: "(705) 555-0123", note: "Asked by text" }) }),
    );
  });

  it("takes a number off only with a reason", async () => {
    wrap(<DoNotCallCard orgId="org-1" companyId="co-1" canManage />);
    fireEvent.click(await screen.findByRole("button", { name: /take britney lebars off the list/i }));
    const confirm = screen.getByRole("button", { name: /take off the list/i });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/why/i), { target: { value: "They asked us to call again" } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(api.fetch).toHaveBeenCalledWith("/api/organizations/org-1/companies/co-1/do-not-call", { method: "DELETE", body: JSON.stringify({ id: "d-1", reason: "They asked us to call again" }) }),
    );
  });

  it("members see the list but can't change it", async () => {
    wrap(<DoNotCallCard orgId="org-1" companyId="co-1" canManage={false} />);
    await waitFor(() => expect(screen.getByText("Britney Lebars")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /add a number/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /off the list/i })).not.toBeInTheDocument();
  });
});
