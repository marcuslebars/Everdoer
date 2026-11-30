import { FileText, Images, Info, LayoutList, Mail, Megaphone, MessageCircleQuestion, type LucideIcon } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PAGE_TEMPLATES, type PageTemplate, type TemplateContext } from "@/lib/site-templates";

const ICONS: Record<string, LucideIcon> = { blank: FileText, about: Info, services: LayoutList, contact: Mail, landing: Megaphone, faq: MessageCircleQuestion, work: Images };

/** Block names a template would put on the page, for its card. */
function contents(template: PageTemplate, ctx: TemplateContext): string {
  const names: Record<string, string> = { text: "Text", image_text: "Photo and text", features: "Points", accordion: "Questions", cta: "Button band", contact: "Contact", form: "Form", gallery: "Photos" };
  return template
    .build(ctx)
    .map((d) => names[d.type] ?? d.type)
    .join(" · ");
}

/**
 * "Add page" (docs/site-builder.md → "Templates"): a blank page or one already laid out and
 * filled in from the site (About, Services, Contact, Landing, Questions, Our work).
 */
export function AddPageDialog({ open, onOpenChange, ctx, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; ctx: TemplateContext; onPick: (template: PageTemplate) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a page</DialogTitle>
          <DialogDescription>Start blank or from a page that's laid out and filled in from your site. You can change everything after.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 sm:grid-cols-2">
          {PAGE_TEMPLATES.map((t) => {
            const Icon = ICONS[t.id] ?? FileText;
            return (
              <button
                key={t.id}
                type="button"
                className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-left hover:border-primary hover:bg-primary/5"
                onClick={() => {
                  onPick(t);
                  onOpenChange(false);
                }}
              >
                <Icon className="mt-0.5 h-4 w-4 flex-none text-primary" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{t.label}</span>
                  <span className="block text-xs leading-snug text-muted-foreground">{t.description}</span>
                  {t.id !== "blank" ? <span className="mt-1 block truncate text-[11px] text-muted-foreground/80">{contents(t, ctx)}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
