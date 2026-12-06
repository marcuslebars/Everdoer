/**
 * "Have Everly call about it" on a quote (components/quotes/QuoteCallButton.tsx): consent on file
 * or ticked, blocked when the number is on the do-not-call list, and the call request carries it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ view: null as unknown, request: vi.fn() }));
vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  fetchAiCallView: async () => api.view,
  requestQuoteAiCall: (...a: unknown[]) => api.request(...a),
}));

import { QuoteCallButton } from "@/components/quotes/QuoteCallButton";

const view = (over: Record<string, unknown> = {}) => ({ availability: "enabled", unavailableReason: null, hasPhone: true, hasConsent: false, doNotCall: false, maxChars: 1000, calls: [], ...over });

function wrap(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

const button = <QuoteCallButton orgId="org-1" quoteId="q-1" contactId="ct-1" firstName="Sam" />;

beforeEach(() => {
  api.request.mockReset().mockResolvedValue({ status: "placed", message: "Calling Sam now. I'll text you how it went.", salesCallId: "sc-1", runAt: "2026-12-07T15:00:00Z" });
});

describe("QuoteCallButton", () => {
  it("calls once the owner confirms Sam asked to be called", async () => {
    api.view = view();
    wrap(button);
    fireEvent.click(screen.getByRole("button", { name: /call about it/i }));
    await waitFor(() => expect(screen.getByText(/sam asked us to call them/i)).toBeInTheDocument());
    const call = screen.getByRole("button", { name: /call sam/i });
    expect(call).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(call);
    await waitFor(() => expect(api.request).toHaveBeenCalledWith("org-1", "q-1", { customerAsked: true }));
  });

  it("with consent on file there's no checkbox", async () => {
    api.view = view({ hasConsent: true });
    wrap(button);
    fireEvent.click(screen.getByRole("button", { name: /call about it/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /call sam/i })).toBeEnabled());
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /call sam/i }));
    await waitFor(() => expect(api.request).toHaveBeenCalledWith("org-1", "q-1", { customerAsked: false }));
  });

  it("says why it can't call (do-not-call) and won't", async () => {
    api.view = view({ hasConsent: true, doNotCall: true });
    wrap(button);
    fireEvent.click(screen.getByRole("button", { name: /call about it/i }));
    await waitFor(() => expect(screen.getByText(/do-not-call list/i)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /call sam/i })).toBeDisabled();
  });
});
