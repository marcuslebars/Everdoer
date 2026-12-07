/**
 * Your AI (docs/your-ai.md): what the assistant does for you, as plain switches, plus its name and
 * tone. Each switch is the same setting as in Settings → AI front desk; "Customize" goes there for
 * the details (timings, wording, hours). Where calling your own assistant is switched on
 * (docs/owner-line.md), owners and admins also see what they've told it about themselves.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bot, ChevronRight, Loader2, PhoneCall } from "lucide-react";
import { useOrg } from "@/lib/org-context";
import { useAuth } from "@/lib/auth-context";
import { useCompanies } from "@/lib/api-hooks";
import { AiReadinessCard } from "@/components/front-desk/AiReadinessCard";
import { AiValueCard } from "@/components/your-ai/AiValueCard";
import { CallReviewsCard } from "@/components/your-ai/CallReviewsCard";
import { DoNotCallCard } from "@/components/your-ai/DoNotCallCard";
import { cn } from "@/lib/utils";
import { PerBusinessPicker } from "@/components/layout/PerBusinessPicker";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";
import { ErrorBanner } from "@/components/ui/StateViews";
import { YOUR_AI_GROUPS, useUpdateYourAi, useYourAi, type YourAiSwitch, type YourAiTone, type YourAiView } from "@/lib/your-ai-api";

// "Standard" = no tone set: each conversation's built-in wording.
const TONES: Array<{ value: YourAiTone | null; label: string }> = [
  { value: null, label: "Standard" },
  { value: "friendly", label: "Friendly" },
  { value: "professional", label: "Professional" },
  { value: "casual", label: "Casual" },
];

/** "Needs your AI phone number" → "needs your AI phone number" (it follows a colon). */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function SwitchRow({ item, canManage, busy, onChange }: { item: YourAiSwitch; canManage: boolean; busy: boolean; onChange: (on: boolean, choice?: string) => void }) {
  const id = `your-ai-${item.key}`;
  // On, but something it depends on is missing: say plainly it isn't running, instead of a green
  // switch that reads as "working".
  const waiting = item.on && Boolean(item.needs);
  return (
    <li className="py-3.5 flex items-start gap-4" data-testid={id}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="text-sm font-medium text-foreground cursor-pointer">
            {item.label}
          </label>
          {waiting && (
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">Not running yet</span>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">{item.description}</p>
        {item.needs && (
          <p className="text-xs text-warning mt-1">{waiting ? `Switched on, but it won't run until this is done: ${lowerFirst(item.needs)}` : item.needs}</p>
        )}
        {item.alsoDoneBy && (
          <p className="text-xs text-muted-foreground mt-1">
            Your “{item.alsoDoneBy}” automation does this too.{" "}
            <Link to="/automations" className="text-primary hover:underline">
              Manage it in Automations
            </Link>
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          {item.on && item.choices && (
            <div role="radiogroup" aria-label={`${item.label}: how`} className="flex items-center gap-1 rounded-md bg-secondary p-0.5">
              {item.choices.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={item.choice === c.value}
                  disabled={!canManage || busy}
                  onClick={() => item.choice !== c.value && onChange(true, c.value)}
                  className={cn(
                    "px-2 py-0.5 rounded text-xs font-medium transition-colors disabled:cursor-not-allowed",
                    item.choice === c.value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          {item.customize && (
            <Link to={item.customize} className="inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline">
              Customize <ChevronRight className="w-3 h-3" />
            </Link>
          )}
        </div>
      </div>
      <Switch
        id={id}
        checked={item.on}
        disabled={!canManage || busy}
        onCheckedChange={(on) => onChange(on)}
        aria-label={waiting ? `${item.label} (not running yet)` : item.label}
        className={cn(waiting && "data-[state=checked]:bg-warning")}
      />
    </li>
  );
}

function PersonaCard({
  view,
  canManage,
  busy,
  onSave,
  onSaveOwnerName,
}: {
  view: YourAiView;
  canManage: boolean;
  busy: boolean;
  onSave: (name: string | null, tone: YourAiTone | null) => void;
  onSaveOwnerName: (ownerName: string | null) => void;
}) {
  const [name, setName] = useState(view.persona.name ?? "");
  useEffect(() => setName(view.persona.name ?? ""), [view.persona.name]);
  const trimmed = name.trim();
  const nameChanged = trimmed !== (view.persona.name ?? "");
  const savedOwner = view.persona.ownerName ?? "";
  const [ownerName, setOwnerName] = useState(savedOwner);
  useEffect(() => setOwnerName(savedOwner), [savedOwner]);
  const ownerTrimmed = ownerName.trim();
  const ownerChanged = ownerTrimmed !== savedOwner;

  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="flex items-center justify-center w-10 h-10 rounded-full bg-primary/15 text-primary shrink-0">
          <Bot className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">Your assistant</h2>
          <p className="text-xs text-muted-foreground">The name it uses with customers, and how it sounds.</p>
        </div>
      </div>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (nameChanged) onSave(trimmed || null, view.persona.tone);
        }}
      >
        <div>
          <label htmlFor="your-ai-name" className="text-xs font-medium text-muted-foreground">
            Name
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="your-ai-name"
              value={name}
              maxLength={20}
              disabled={!canManage || busy}
              placeholder={view.persona.defaultName}
              onChange={(e) => setName(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            {nameChanged && (
              <button type="submit" disabled={!canManage || busy} className="rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                Save
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Leave empty to use “{view.persona.defaultName}” on the phone.</p>
        </div>
        <div className="sm:order-last">
          <label htmlFor="your-ai-owner-name" className="text-xs font-medium text-muted-foreground">
            Your name
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="your-ai-owner-name"
              value={ownerName}
              maxLength={20}
              disabled={!canManage || busy}
              placeholder="e.g. Marcus"
              onChange={(e) => setOwnerName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (ownerChanged) onSaveOwnerName(ownerTrimmed || null);
                }
              }}
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            {ownerChanged && (
              <button
                type="button"
                disabled={!canManage || busy}
                onClick={() => onSaveOwnerName(ownerTrimmed || null)}
                className="rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                Save
              </button>
            )}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">What it calls you with customers, like “{ownerTrimmed || "Marcus"} will call you back”.</p>
        </div>
        <div>
          <span id="your-ai-tone" className="text-xs font-medium text-muted-foreground">
            Tone
          </span>
          <div role="radiogroup" aria-labelledby="your-ai-tone" className="mt-1 flex items-center gap-1 rounded-md bg-secondary p-1 w-fit">
            {TONES.map((t) => {
              const selected = view.persona.tone === t.value;
              return (
                <button
                  key={t.value ?? "standard"}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!canManage || busy}
                  onClick={() => !selected && onSave(view.persona.name, t.value)}
                  className={cn(
                    "px-3 py-1 rounded text-sm font-medium transition-colors disabled:cursor-not-allowed",
                    selected ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </form>
    </section>
  );
}

const BRIEF_PLACEHOLDER = [
  "About me: I own two businesses and do most of the selling myself.",
  "",
  "My businesses: what each one does, who the customers are, a typical job and price.",
  "",
  "Right now: the two or three things I'm pushing on this month.",
  "",
  "How I like things: short answers, numbers first, ask me before anything goes to a customer.",
].join("\n");

/** What the owner's own assistant knows about them when they call it (docs/owner-line.md → "The brief"). */
function OwnerBriefCard({ view, busy, onSave }: { view: YourAiView; busy: boolean; onSave: (brief: string | null) => void }) {
  const saved = view.ownerLine?.brief ?? "";
  const max = view.ownerLine?.maxChars ?? 6000;
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const changed = text.trim() !== saved.trim();
  const over = text.trim().length > max;
  const name = view.persona.name ?? view.persona.defaultName;

  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="flex items-center justify-center w-10 h-10 rounded-full bg-primary/15 text-primary shrink-0">
          <PhoneCall className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">When you call {name}</h2>
          <p className="text-xs text-muted-foreground">
            What {name} should already know when you call from your own phone: who you are, what each of your businesses does, and what matters right now. Customers never hear this.
          </p>
        </div>
      </div>
      <form
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed && !over) onSave(text.trim() || null);
        }}
      >
        <label htmlFor="your-ai-brief" className="text-xs font-medium text-muted-foreground">
          About you and your businesses
        </label>
        <textarea
          id="your-ai-brief"
          value={text}
          rows={10}
          disabled={busy}
          placeholder={BRIEF_PLACEHOLDER}
          aria-describedby="your-ai-brief-help"
          aria-invalid={over}
          onChange={(e) => setText(e.target.value)}
          className="mt-1 block w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p id="your-ai-brief-help" className={cn("text-[11px]", over ? "text-destructive" : "text-muted-foreground")}>
            {over
              ? `That's ${(text.trim().length - max).toLocaleString()} characters too long. Trim it and save.`
              : "Saved on this business. Calls to your other businesses use it too, unless they have notes of their own."}
          </p>
          {changed && (
            <button type="submit" disabled={busy || over} className="rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
              Save
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

export default function YourAiPage() {
  const { organizationId, companyId } = useOrg();
  const { session } = useAuth();
  const role = session?.organizations.find((o) => o.id === organizationId)?.membershipRole ?? "member";
  const canManage = role === "owner" || role === "admin";
  const { data: companies } = useCompanies(organizationId);
  const effectiveCompanyId = companyId ?? companies?.[0]?.id ?? null;
  const companyName = companies?.find((c) => c.id === effectiveCompanyId)?.name;
  const { data, isLoading, isError, refetch } = useYourAi(organizationId, effectiveCompanyId);
  const update = useUpdateYourAi(organizationId, effectiveCompanyId);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const flip = (item: YourAiSwitch, on: boolean, choice?: string) => {
    setPendingKey(item.key);
    update.mutate(
      { switch: item.key, on, ...(choice ? { choice } : {}) },
      {
        onSuccess: () => toast.success(on ? `${item.label}: on` : `${item.label}: off`),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't save that. Try again."),
        onSettled: () => setPendingKey(null),
      },
    );
  };

  const savePersona = (name: string | null, tone: YourAiTone | null) => {
    setPendingKey("persona");
    update.mutate(
      { persona: { name, tone } },
      {
        onSuccess: () => toast.success("Saved"),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't save that. Try again."),
        onSettled: () => setPendingKey(null),
      },
    );
  };

  const saveOwnerName = (ownerName: string | null) => {
    if (!data) return;
    setPendingKey("persona");
    update.mutate(
      { persona: { name: data.persona.name, tone: data.persona.tone, ownerName } },
      {
        onSuccess: () => toast.success("Saved"),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't save that. Try again."),
        onSettled: () => setPendingKey(null),
      },
    );
  };

  const saveBrief = (brief: string | null) => {
    setPendingKey("brief");
    update.mutate(
      { ownerBrief: brief },
      {
        onSuccess: () => toast.success("Saved. It's used from your next call."),
        onError: (err) => toast.error(err instanceof Error ? err.message : "Couldn't save that. Try again."),
        onSettled: () => setPendingKey(null),
      },
    );
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Your AI</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          What your assistant does for you{companies && companies.length > 1 && companyName ? ` at ${companyName}` : ""}. These are the same settings as in Settings; Customize has the details.
        </p>
        {!canManage && <p className="text-xs text-muted-foreground mt-1">Only owners and admins can change these.</p>}
      </header>

      <PerBusinessPicker companies={companies} shownCompanyId={effectiveCompanyId} what="These settings" />

      <AiReadinessCard orgId={organizationId} companyId={effectiveCompanyId} hideDuringSetup={false} omit={["texts", "calls"]} />

      <AiValueCard orgId={organizationId} companyId={effectiveCompanyId} assistantName={data?.persona.name ?? null} />

      <CallReviewsCard orgId={organizationId} companyId={effectiveCompanyId} canManage={canManage} />

      {isError ? (
        <ErrorBanner message="Couldn't load your AI's settings." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground py-8">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : (
        <>
          <PersonaCard view={data} canManage={canManage} busy={pendingKey !== null} onSave={savePersona} onSaveOwnerName={saveOwnerName} />
          {data.ownerLine && canManage && <OwnerBriefCard view={data} busy={pendingKey !== null} onSave={saveBrief} />}
          {YOUR_AI_GROUPS.map((group) => {
            const items = data.switches.filter((s) => s.group === group.id);
            if (items.length === 0) return null;
            return (
              <section key={group.id} className="rounded-xl border border-border bg-card px-5 py-2 shadow-sm">
                <h2 className="pt-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">{group.title}</h2>
                <ul className="divide-y divide-border">
                  {items.map((item) => (
                    <SwitchRow
                      key={item.key}
                      // Customize opens the same business in Settings.
                      item={item.customize && effectiveCompanyId ? { ...item, customize: `${item.customize}&company=${effectiveCompanyId}` } : item}
                      canManage={canManage}
                      busy={pendingKey !== null}
                      onChange={(on, choice) => flip(item, on, choice)}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          <DoNotCallCard orgId={organizationId} companyId={effectiveCompanyId} companyName={companies && companies.length > 1 ? companyName : null} canManage={canManage} />
          <p className="text-center text-xs text-muted-foreground pb-2">
            Everything else your AI can do is in{" "}
            <Link to="/settings?section=front-desk" className="text-primary hover:underline">
              Settings → AI front desk
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}
