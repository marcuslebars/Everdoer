# Site builder (drag-and-drop editing for generated sites)

Generated sites (docs/done-for-you.md → "Generated sites") start from facts and AI copy. The
builder lets owners add to them and shape them: blocks on a live preview, dragged into place.

Delivery, one PR at a time:

1. **Block model + renderer** (this doc's first half): `settings.blocks`, nine block types, drawn
   in all three looks, saved through `PATCH …/site { blocks }`.
2. **Live-preview editor**: a full-screen builder (desktop and tablet first) with the real page
   in an iframe, a block list you drag to reorder, click-to-edit panels, an "Add block"
   library, and draft → publish.
3. **Pages and menu**: the owner's own pages built from the same blocks, plus a top menu
   (see "Pages and menu" below).

On phones the same builder switches to a one-column layout (see "On phones").

## Blocks

The middle of the home page (between the hero and the quote form, which stay fixed) is an
ordered list of blocks, stored on `company_sites.content.settings.blocks`
(`src/server/services/dfy/site-blocks.ts`). `null` means not customised: the six built-in
sections in `settings.sections` order, so every existing page renders exactly as before.
Settings survive a regenerate, so blocks do too.

| Type | What it shows | Owner fills in |
|---|---|---|
| `section` | One of the six built-in sections (`services`, `steps`, `photos`, `about`, `reviews`, `faqs`) | Nothing here: move or hide it. Its words come from the facts and the wording edits |
| `text` | Heading + paragraphs | heading, body |
| `image_text` | Image beside text, optional button | heading, body, image (https), left/right, button |
| `gallery` | Photos as a grid, masonry or a slideshow, with a viewer | up to 24 images with alt text, captions and crop points; style, viewer, autoplay (see "Galleries and photos") |
| `video` | YouTube (privacy-enhanced `youtube-nocookie.com`) or Vimeo (`dnt=1`) player | a link; stored as provider + id |
| `cta` | Centred heading, text, one big button | heading, text, button |
| `testimonials` | Quote cards | up to 12 quotes with name and detail (the owner's own; no review markup) |
| `buttons` | A row of buttons | up to 6, primary or secondary |
| `contact` | Phone, area/address and hours from the facts, social links, a map | which facts to show, a map place/address (Google Maps keyless embed), social links |
| `embed` | The owner's HTML/widget code | code (≤ 20 KB), height 80–2000 px |
| `posts` | The newest posts as cards ("Latest posts") | heading, how many (1–12), dates on/off, "All posts" button on/off (see "Posts") |
| `form` | The owner's own form, sent to Everdoer as a lead | heading, text, up to 20 questions, button, thank-you message, lead name (see "Forms") |
| `countdown` | A clock counting down to a deadline, with a button | heading, text, end time, seconds on/off, button, what happens at zero (see "Countdown") |
| `calculator` | A price calculator: visitors answer, the price updates, and they can send it as a lead | heading, text, up to 8 questions with prices, starting price, minimum, range, small print, sending on/off (see "Price calculator") |

Each custom block also has `hidden` and a `tone` (`plain`, `tinted` = the soft brand colour,
`brand` = the main colour with light text).

### Rules (`parseSiteBlocks`)

- Each built-in section appears exactly once. One we add later shows up at the end, visible
  (same as `parseSiteSections`). Built-ins can be hidden, never deleted.
- At most 40 custom blocks. Ids are kept when valid and unique (`[a-z0-9-]`, 3–40, never `s-…`),
  else a fresh `blk-N`. A block with nothing to show (a gallery with no images, a non-YouTube
  video) is dropped.
- Text is plain text: line breaks and blank-line paragraphs survive, and the renderer escapes
  everything. Owner content isn't fact-screened (it's their own claim, like `edits`).
- Links: http(s), `tel:` digits, `mailto:` one address, or an in-page `#anchor`. Anything else
  (`javascript:`, `data:`, …) is dropped. A `#quote` button disappears on a page with no form
  and no phone.
- Images: https only. Social links must be on that network's own domain.
- Saving blocks also sets `settings.sections` to the order they imply. Saving the old Sections
  list while blocks exist moves the built-ins within the slots they already hold
  (`applySectionsToBlocks`). `blocks: null` goes back to the built-ins.

### Embed safety

Sites are served from `app.everdoer.com/s/<slug>`, the app's own origin, so embed code must
never run there. It's only ever drawn as
`<iframe sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox" srcdoc="…escaped…">`:
no `allow-same-origin`, so it runs in an opaque origin and can't read the page, its cookies or
the app; no `allow-top-navigation`, so it can't redirect the visitor. Video and map are iframes
from their own providers.

### Drawing (`site-render-blocks.ts`)

Each block is `<section class="section flow blk blk--<type> tone-<tone>" id="b-<id>">` with the
usual `.wrap` / `.section-head`, so every look styles it like its own sections; `BLOCK_CSS` adds
the layouts (split, gallery, quotes, video 16:9, map). With `editor: true` (the builder's
preview) every block, built-ins included, carries `data-block="<id>"`. The public page doesn't.

Only the home page has blocks for now; service and town pages are unchanged.

## The editor (`/website/builder`)

Settings → Your website → **Edit in the builder** (owners and admins). 900 px and wider gets the
three-panel layout below; narrower screens get the phone layout ("On phones").
`?company=` picks the business, the same rule as Settings.

```
┌ top bar: ← Settings · name / Live · device toggle · undo/redo · Live page · Publish changes ┐
│ blocks (drag to reorder) │      live preview (iframe)       │ inspector (selected block) │
└───────────────────────────┴──────────────────────────────────┴────────────────────────────┘
```

- **Block list** (`components/website/builder/BlockList.tsx`, dnd-kit sortable, with keyboard
  dragging): between fixed "Top of the page" and "Quote form" rows. Each row has a drag handle,
  an eye to hide or show it, and a warning icon when it has nothing to show yet.
- **Add block** (`AddBlockMenu.tsx`): the nine types, inserted below the selected block (else at
  the end) and selected.
- **Inspector** (`BlockInspector.tsx`): the selected block's fields, its background, show/hide,
  duplicate and delete (built-ins: hide only, with a link to Settings for their words). Images
  are uploaded (`kind: "block"`, re-encoded in the browser to JPEG ≤ 1600 px, stored under the
  company's folder in `site-images` and **not** added to the business's photos) or picked from
  the business's photos. Links pick a kind: the quote form, a phone number, a web address, an
  email, or a block on the page.
- **Live preview** (`BuilderPreview.tsx`): `POST …/site/preview { blocks }` draws the home page
  from the unsaved blocks (owners/admins, nothing stored, `editor: true`, no stats or reviews
  scripts), about 350 ms after each change; an older response never replaces a newer one. It's
  shown in `<iframe sandbox="allow-scripts" srcdoc>`: no same-origin, so neither the page nor
  any embed code in it can reach the app. A small script added to the page (`PREVIEW_SCRIPT`)
  outlines blocks on hover, turns a click into "select this block" (links and forms do nothing),
  highlights the selected block and keeps the scroll position across redraws. The builder only
  accepts messages whose source is that frame. Computer / tablet (820 px) / phone (390 px) widths.
- **Undo / redo**: up to 60 steps, ⌘/Ctrl+Z and ⇧⌘/Ctrl+Z when not typing in a field. Typing in
  one field is one step.
- **Saving**: nothing is stored until **Publish changes** ("Save" while the page isn't
  published), which sends `PATCH …/site { blocks }`. On a published page the changes are live
  at once. Blocks with nothing to show yet are listed first ("they'll be removed"). After a save
  the editor shows what the server stored. Leaving with unsaved changes asks first, and the
  browser warns on close or reload.

### Editing text on the page

Any text the owner can change is marked in the preview with `data-edit="<target>"`
(`editAttr` in `site-render.ts`; never on the public page). Clicking it makes it editable in
place (`contenteditable="plaintext-only"`, falling back to `true`; paste is plain text only;
Enter finishes a one-line spot, Escape finishes any). The preview script posts
`textstart` → `text {target, value}` (debounced) → `textdone`, and the builder applies it
with `applyTextEdit` (`src/lib/site-builder.ts`).

| Target | Goes to |
|---|---|
| `headline`, `subhead`, `about` | `edits.*` (empty = ours again) |
| `titles.<section>` | `edits.titles` — the owner's heading for a built-in section (new; `sectionTitle()`) |
| `serviceBlurbs.<key>` | `edits.serviceBlurbs` |
| `faqs.<i>.question/answer`, `steps.<i>.title/text` | `edits.faqs` / `edits.steps` (the first change copies the list the page shows; can't be emptied) |
| `page.title`, `page.description` | the open custom page |
| `block.<id>.heading/body/text/caption`, `block.<id>.button.label`, `block.<id>.items.<i>.quote/name/detail/label` | that block |

Text is trimmed and capped to the same limits the server uses. While the owner types, the
preview isn't redrawn (it already shows the text, and a redraw would drop the cursor); if a
change was refused (an emptied question), it redraws once they stop. Typing is one undo step
per spot. Saving sends the whole `edits` object (`PATCH …/site { edits }`, cleaned by
`parseSiteEdits`; service lines only for services the page still has), and the preview takes
the draft's `edits` too. In the preview, questions show open so their answers can be edited.

### Sizing and layout

Every block, built-in sections included, can carry `layout` (`BlockLayout` in
`src/lib/site-blocks.ts`, cleaned by `parseBlockLayout`). All fields are optional; a missing field
is the look's default, so nothing changes for blocks without one.

| Field | Values | On the page |
|---|---|---|
| `width` | narrow (720) / normal (1080, default) / wide (1320) / full | the content's max width (`.w-*` on the section) |
| `align` | left (default) / center | text, headings, buttons and split blocks centred |
| `space` | 0–240 px | padding above and below |
| `minHeight` | 0–1200 px (0 = fit) | min-height, content centred vertically in the extra room |
| `bgColor` | `#rrggbb` | background colour |
| `bgImage`, `bgDim` | https photo, 0–85 % | a cover photo layer with a black layer over it at that opacity |
| `ink` | auto / light / dark | text colour; auto = light on a photo or a dark colour |
| `columns` | gallery 2–6, testimonials 1–3 | grid columns (phones keep 2 / 1) |
| `split` | 30–70 % (image + text, contact) | how much of the width the image or map takes |

`applyLayout` (`site-render-blocks.ts`) puts it on the block's `<section>`: classes, plus an
inline style built only from clamped numbers, a checked hex colour and the photo URL
percent-encoded for CSS (`cssUrl`: no quote, bracket, backslash or space can end the `url()`).
The old Sections list keeps a built-in section's layout when it moves it.

**In the builder:** "Size and layout" in the block's panel (width, align, spacing and height
sliders, columns, image share, background colour swatches or any colour, background photo
uploaded or from the business's photos with a darkness slider, text colour). On the page, the
selected block shows handles: drag the bottom one for the height (double-click = fit the
content), the side ones for the width (snaps to narrow / normal / wide / full). The preview
script applies the change live while dragging and posts `layout {id, patch}` when it's dropped.

### Fonts and site style

`settings.design` (`SiteDesign` in `src/lib/site-design.ts`, cleaned by `parseSiteDesign`) sits on
top of the look and main colour (`settings.theme`, `settings.color`, which the builder now edits
too). All optional; nothing set = exactly the look.

| Field | Values |
|---|---|
| `fonts` | one of 12 pairings (`FONT_PAIRS`: Archivo, Plus Jakarta Sans, Fraunces + Instrument Sans, Playfair Display + Inter, DM Serif Display + DM Sans, Space Grotesk + Inter, Montserrat + Open Sans, Lora + Source Sans 3, Oswald + Roboto, Poppins, Merriweather + Lato, Bebas Neue + Work Sans) |
| `headingScale` | 80–140 % of the look's heading sizes |
| `textSize` | 15–20 px |
| `headingWeight` | 400 / 600 / 800, snapped to weights the face has |
| `headingCase` | normal / upper |
| `accent` | button colour |
| `background`, `text` | page colours. A dark background repaints the parts the looks paint white or with the light tint (cards, form, footer, top bar, tinted blocks) so text stays readable |
| `buttons` | square / rounded / pill |
| `radius` | 0–28 px corners on cards, photos, videos, maps |

The page loads the pairing's Google Fonts stylesheet instead of the look's (only that
pairing's families, with weights each family actually has), and `designCss` adds rules after the
look's CSS. Selectors start with `body[class]` (or `body[class][class]` for heading sizes and
capitals), so they win without `!important`. Values come only from the font table, clamped
numbers and checked hex colours. The button colour goes through `siteTheme` as the accent.

**In the builder:** **Style** (beside Menu; a palette icon on phones) opens the whole-site
panel: the look, main colour, button colour, font cards shown in their own faces, heading and
text size, heading weight and capitals, button shape, corners, page background and text colour.
Saving sends `theme`, `color` and `design` with the rest.

### Effects

On each block's `layout` (all optional):

| Field | Values | On the page |
|---|---|---|
| `animate` | fade / rise / slide / zoom / clip (wipe) / blur / flip / drop / none; missing = the site's `design.animate` | the block's content animates in as it scrolls into view |
| `stagger` | true | its cards, photos, steps, buttons and list items come in one after another (works with or without `animate`) |
| `shadow` | soft / strong | shadows under its cards, photos, videos and map |
| `hoverZoom` | true (gallery, image + text) | photos zoom slightly under the pointer (hover devices only) |
| `parallax` | true (only with a background photo) | the photo stays put while the page scrolls (desktop; phones scroll it normally) |

`design.animate` sets a default animation for every block (Style → "Animate blocks as they scroll
into view"); a block can pick its own or None. `design.animSpeed` (slow 1.1 s / fast 0.45 s;
missing = 0.7 s) sets `--fx-dur`, which every animation and the stagger delays use.

How it's safe and light: the page gets a small script (`REVEAL_SCRIPT`) only when some block
animates. Blocks start hidden only once that script runs (`html.fx-on`) and an
IntersectionObserver reveals each one; blocks already on screen show at once. Without
JavaScript, or when the visitor asks for reduced motion, the script does nothing and everything
simply shows. Only the content (`> .wrap`) moves, never the background.

**In the builder:** "Effects" in the block's panel (animation with a **Play** button, shadows,
hover zoom, parallax). The preview never runs the reveal script, so blocks don't vanish and
replay on every redraw. Picking an animation, or pressing Play, plays it once on that block
(`play` message), after the redraw if there is one.

### Dividers

A shaped edge at the top and/or bottom of any block (`layout.dividerTop`, `layout.dividerBottom`:
`{shape, height 16–200, flip?}`), shapes from `DIVIDER_SHAPES`: wave, layered waves, curve, arch,
slant, zigzag, scallop, point, steps, cloud. Each shape is one or more SVG paths in a 1200×100 box
(`DIVIDER_PATHS`, shared with the builder's shape buttons); a top edge is the same path upside
down, flip mirrors it.

How it's drawn (`site-render-blocks.ts`):

- The block gets a transparent border as tall as each shape (its background still paints under a
  border) and a CSS mask: a plain rectangle for the middle plus the shape (an SVG data URL built
  only from our own paths, URL-encoded) for each edge. Its background, tone, colour or photo is cut
  into the shape; content never sits in the border, so it's never cut.
- `stitchDividers()` runs over the page's parts (hero, blocks, quote form) in `documentHtml`: the
  divided block moves over its neighbour by the shape's height (negative margin), the neighbour
  gets that much extra room (transparent border, and `--bt`/`--bb` so its background photo layer
  reaches under the shape), and stacking order puts each shape above the part it overlaps. When
  both blocks have a shape on the edge they share, the lower block's shape is the one you see.
  Pages without dividers come out exactly as before.
- A divided block with no background of its own (no colour, photo, art, tinted or brand tone)
  gets one so the shape shows (`div-auto`): a light tint, or the page colour (`div-alt`) when the
  block its shape lies over is tinted too, so two plain blocks with dividers still contrast.

**In the builder:** "Dividers" in the block's panel: None or a shape for the top and bottom edge
(little pictures of each), height slider, Flip.

### Background art

Animated art behind any block (`layout.art`: `{kind, colors?, speed?}`), in place of a background
photo. Kinds (`ART_KINDS`): flowing gradient, floating blobs, aurora, waves, particles, bubbles,
drifting dots, moving lines, film grain. `colors` is up to three checked hex colours (base,
shapes, accent); none = the site's main and accent colours (`--p`, `--a`), with the text in the
site's "on main colour". With colours, the text is light or dark from the base colour. `speed`:
slow / fast (missing = normal).

How it's drawn (`renderArt`, `ART_CSS`, `ART_SCRIPT` in `site-render-blocks.ts`):

- A `.blk-art` layer behind the content (and under any divider) with fixed markup and the colours
  as CSS variables; everything moves with CSS animations, transforms and opacity where possible.
  Particles are drawn on a canvas (at most 90, pixel ratio capped at 2).
- Every block with art gets a small pause button (keyboard-reachable, `aria-pressed`). The
  script pauses art that's off screen (`art-idle`) or in a hidden tab, and the particles stop
  drawing then.
- Visitors who ask for less motion get still art and no pause button; the particles draw once.
- `ART_CSS` and `ART_SCRIPT` are only on pages that use art (the builder preview included, so
  the owner sees it move).

**In the builder:** "Background art" in the block's panel: pictures of each kind, colours (site
colours, presets such as Night, Sunset, Ocean, or picked), speed.

### 3D and WebGL effects

Two kinds, both drawn by the **site effects bundle** (three.js plus our shaders, `src/site-fx/`):

- **3D scenes**: art kinds `shapes3d` (floating shapes), `wavegrid3d` (wave grid), `galaxy3d`,
  `globe3d`, `blob3d` (liquid blob), in the art's colours. They follow the pointer and leave the
  middle (where the text is) clear on wide blocks.
- **Photo effects** (`layout.photoFx`, only with a background photo and no art): `liquid`,
  `grain` (film grain), `lines` (reeded glass), `circles` (lens rings) with WebGL; `tilt` (follows
  the pointer), `pan` and `zoom` (slow Ken Burns) with CSS only.

How it loads (`fxLoaderScript`, inline on pages with `data-fx` or tilt):

- Every effect has a still version that shows first and stays wherever the effect can't run: a
  still gradient in the art's colours for a 3D scene, the plain photo for a photo effect.
- The bundle (~540 KB, ~135 KB gzipped) is fetched only when such a block comes near the screen
  (500 px), and only with WebGL, no reduced motion, no data saver, 4+ CPU cores and 4+ GB of memory
  where the browser reports them. Each effect then starts when its own block comes near.
- Each effect is one canvas, faded in over the still version after its first frame, with the
  pixel ratio capped (2, or 1.5 on phones), fewer things drawn on narrow screens, paused with the
  pause button, off screen or in a hidden tab (the same `art-paused` / `art-idle` as art), and
  removed if the WebGL context is lost or anything throws.
- WebGL photo effects load the photo with CORS; if the host doesn't allow it, nothing changes.
  Photos uploaded in the builder (our storage) and stock photos allow it.
- The bundle is served by the app at `/site-fx/fx.<hash>.js`, an absolute URL in
  `SiteRenderOptions.fxScriptUrl` (`siteRuntime`), so it loads on custom domains too. Without that
  option, the still versions stay.

**Rebuilding the bundle:** after changing `src/site-fx/`, run `npm run build:site-fx`. It writes
`public/site-fx/fx.<hash>.js` (removing the old one) and `src/lib/site-fx-asset.ts` with the new
name; commit both. A test checks that the file and the name match.

**In the builder:** the 3D scenes are a "3D" row in "Background art"; photo effects are under
Effects → "Background photo effect" when the block has a background photo.

### Scrolling text, accordion, highlights, tilt and button styles

- **Scrolling text** (`marquee` block): up to 12 short phrases that scroll across the full width,
  with a separator (dot, star, slash, nothing), speed, size and direction. Two identical halves
  move by half their width so the loop is seamless; each half repeats the words until it's long
  enough for a wide screen. Only the first run is read out (the rest is `aria-hidden`). It pauses
  under the pointer, has the pause button (and off-screen pausing) like art, and stays still and
  wraps for visitors who ask for less motion. Words are editable on the page.
- **Accordion** (`accordion` block): up to 20 titles that open to show text, as native
  `<details>` (no script, keyboard-friendly); optionally the first starts open. Open in the
  builder preview so every item can be edited on the page.
- **Highlights:** `==words==` in the headline, section titles, block headings, page titles and
  block text become `<mark class="hl">` (`rich()` in site-render.ts escapes the text first, then
  only adds the mark). `design.highlight`: marker (default), underline, box, colour. In a block
  that animates, the highlight draws in after the block appears. Meta titles, breadcrumbs and menu
  labels drop the markers. Editing on the page turns marks back into `==…==` while typing.
- **Tilt** (`layout.tilt`): cards and photos in the block tilt toward the pointer with a soft
  glare (`TILT_SCRIPT`, only on pages with tilt; hover devices without reduced motion only).
- **Button styles** (`design.buttonStyle`: outline, soft, shadow, gradient; missing = solid) and
  hover (`design.buttonHover`: lift, grow, glow, shine; missing = the look's brighten). Styles work
  from each button's own colours, so they suit every look and dark blocks.

### Top of page

The home page's hero is selectable in the builder like a block: "Top of page" above the blocks,
or click it in the preview (`data-block="@hero"`, `PART_IDS` in `src/lib/site-parts.ts`). Its
settings live in `content.settings.parts.hero` (`SiteHero`, cleaned by `parseSiteParts` in
`site-parts.ts`), threaded like `design` through the PATCH and preview routes, `updateSiteEdits`,
the site view and the builder draft (`parts`).

- **Photo:** `photoPlace` beside / behind / none (missing = the look's own: Classic behind, Bold
  and Clean beside) and `photo` (the owner's pick, uploaded or from their photos; it also replaces
  the stock photo, so no stock credit). Behind = the photo becomes the hero's background layer
  (like a block's, dimmed 45% by default, light text) and photo effects apply to it.
- **Words and buttons:** `kicker` (a line above the headline, editable on the page as
  `hero.kicker`, highlights allowed), hide the call / quote / booking buttons or the rating, one
  more button (`button`, checked like block links).
- **Everything a block has:** `layout` is a `BlockLayout` run through `applyLayout` (which now
  takes a `<header>` as well as a `<section>`): width, alignment, space, height (drag handle too),
  colours, text colour, background art and 3D, animation, and a bottom divider (no top one).
  `fullScreen` makes it at least as tall as the screen.
- Without hero settings the look's own hero renders exactly as before.

### Header and footer

Both are on every page and selectable in the builder ("Header" above and "Footer" below the
block list, or click them in the preview: `@header`, `@footer`). Stored in `parts.header` and
`parts.footer` (`SiteHeader`, `SiteFooter`, cleaned by `parseSiteParts`).

- **Header:** the owner's logo (uploaded; missing = the company logo), show logo / name / both,
  logo size (24–96 px), sticky, background colour (text turns light or dark), hide the phone, a
  button, and an announcement strip above it (text editable on the page, optional link and colour).
- **Footer:** a few lines about the business (editable on the page), up to 8 links and 8 social
  pages (checked like the contact block's), hide the contact details or the areas we serve, a
  "© year name" line, background colour.
- Without settings both render exactly as before.

### Search and sharing

- **Home page** ("Search and sharing" next to the home page's name): its title and description in
  Google (missing = ours, shown as the placeholder from `homeSeoDefaults`), the picture when any
  page is shared (`og:image`; missing = the first photo, else the logo) and the tab icon (missing
  = the org favicon, else the logo). Stored in `parts.seo`.
- **The owner's pages** (Page settings): a title in Google (missing = "Title | Business"), a
  share picture, and "Show in Google" off (`noindex`: a robots noindex tag and left out of the
  sitemap; the page still opens for anyone with the link, e.g. a thank-you page).
- Both panels show a Google-style preview, cut where Google cuts (about 60 / 155 characters).
- Descriptions drop `==highlight==` markers.

### More blocks

- **Before and after** (`beforeafter`): two photos, the "before" on top cut at a line the visitor
  drags. The line is a real range input (keyboard and screen-reader friendly) moved by
  `BLOCKS_SCRIPT`; without script it shows half and half. Needs both photos.
- **Numbers** (`stats`): up to 6 big values with labels, counting up once as they scroll into view
  (`count`; the value's prefix, commas, decimals and suffix are kept: "1,200+", "4.9★"; not for
  reduced motion).
- **Pricing** (`pricing`): up to 4 plans: name, price, period, features (one per line), a button,
  "Most popular".
- **Team** (`team`): up to 12 people: photo (initials without one), name, role, a line about them.
- **Features** (`features`): up to 12 points, each with an icon from a fixed set
  (`src/lib/site-feature-icons.ts`, Lucide, ISC), a title and a line.
- **Logos** (`logos`): up to 12 logos in a centred strip, grey until hovered (optional).
- **Map** (`map`): a Google map of any address or place (no API key; same embed as the contact
  block), with a height.
- **Space** (`spacer`): 8–240 px of room, optionally with a thin line.

Numbers, pricing, team and features take 2–4 columns (Layout), stagger and tilt. List fields
(values, labels, names, prices, titles) are editable on the page.

### Forms

A **Form** block (`form`) is the owner's own form: a sign-up, a booking request, a survey.
Up to 20 questions (`fields`), each with a kind, a label (≤ 80), "must be answered" and, for
the three choice kinds, up to 12 choices (≤ 60 each):

| Kind | Input |
|---|---|
| `name`, `email`, `phone` | text / email / tel with autocomplete |
| `text`, `textarea` | short and long answers |
| `number`, `date` | number and date pickers |
| `select`, `radio`, `checkboxes` | dropdown, one choice, tick boxes |

The parser drops questions with an unknown kind or no label, and choice questions with no
choices. A form needs an `email` or a `phone` question (else the whole block is dropped, and
the builder says so), because every answer becomes a lead someone has to reply to.

**Where answers go.** No new endpoint: `BLOCK_FORM_SCRIPT` posts to the company's public form
(`/api/public/forms/<key>`, the same one as the quote form) with the same bot checks (honeypot,
fill time, Turnstile, rate limits, allowed origins). The first `name`, `email` and `phone`
answers fill the lead's contact fields; every other answer is a "Question: answer" line in the
message, under "Form: <heading>"; the service is the owner's lead name, else the heading. A
`phone` question adds the text message consent box. The script checks required answers, the
email's shape and that there's a phone or an email before sending, then shows the thank-you
message in place of the form. Without an active form key the block shows only in the builder.

**On the business's own domain** Turnstile can't verify (its site key lists our hosts only), so,
like the quote form, the block there is the heading plus an iframe of
`<app>/s/<slug>/form-frame/<blockId>` (`renderFormFrame`): the form alone in the site's look,
noindex, posting from our host with `framed` and `embedOrigin` (the custom domain is already
an allowed origin). `FORM_FRAME_PARENT_SCRIPT` gives each frame the page's address (`?ref=`,
for the lead's page and UTM tags) and sizes it from the frame's height messages. The frame only
renders a visible form block on a published site with a form key; anything else is the 404.
`form-frame` is a reserved page address.

In the builder the form is a non-sending preview (`data-preview`); question labels and the
button are editable on the page.

### Countdown

A **Countdown** block (`countdown`) ticks down to a deadline: "Shrink wrap early-bird: 3 days
09:35:58, Ends Friday, December 4 at 10:23 a.m., Book now". The owner picks the end in their own
time (a `datetime-local` box); it's stored as an instant (`ends`, ISO, between 2000 and 2100,
else the block is dropped) with their browser's time zone (`zone`, checked against `Intl`, else
America/Toronto) so "Ends …" reads in their time on the page.

The clock (days, hours, minutes and, with `seconds`, seconds) is drawn hidden and filled in and
ticked by `COUNTDOWN_SCRIPT` from the visitor's clock, so the page never shows "--" without
script and its HTML doesn't change every second (caching and ETags stay put). "Ends …" is plain
text for everyone, screen readers included (the clock itself is `aria-hidden`). On small phones
the labels shorten (Hrs, Min, Sec).

**At zero** (`after`): `hide` takes the block off the page (the server leaves it out once the end
has passed; the script hides the section on a page left open), `message` swaps the clock and
"Ends …" for the owner's line (`afterText`, ≤ 200). The builder always shows an ended countdown,
with a note, and the checkup lists it as something to fix ("Pick a new end time or remove it").

### Price calculator

A **Price calculator** block (`calculator`, "Instant estimate" in Ready-made) shows visitors a
price as they answer a few questions: "Boat length 24 ft, cabin cruiser, stored indoors, vents"
→ "$1,195 – $1,460". Up to 8 questions (`items`), each with a label (≤ 80):

| Kind | Visitor sees | Owner sets |
|---|---|---|
| `number` | a number box | unit (≤ 16, "ft"), price for each, lowest, highest, where it starts (whole numbers) |
| `choice` | one choice: radio buttons, or a dropdown past 4 options | up to 8 options with a price each; or "Choices multiply the price" (`times`: ×1, ×1.5, ×12) |
| `extra` | a tick box | the amount it adds |

**The sums** (`calcEstimate`, `src/lib/site-calc.ts`, PURE): starting price (`base`) + each
number × its price (held to its lowest/highest) + each added choice + each ticked extra, then ×
each multiplying choice, never below the `minimum`, rounded to the dollar. With a `range`
(0–50 %), the price shows as low–high, each rounded to the nearest $5. The renderer works out
the starting answers' price for the first paint (so it shows without script); `CALC_SCRIPT`
redoes the same sums in the browser on every change. Prices are clamped to $1,000,000 (choices
and extras can be negative, for a discount; multipliers 0–100); `showPrices` puts "+$45" or
"×1.5" beside each option.

**Sending** (`send`). The whole calculator is then one `BLOCK_FORM_SCRIPT` form (`form.bform`)
with name, phone and email under the price: same endpoint, bot checks and text consent as a form
block, at least a phone or an email. Each answer is a "Question: answer" line ("Boat length
(ft): 24", "Vents: Yes") and the price they saw is an "Estimate: …" line; the lead's service is
the owner's lead name, else the heading. On the business's own domain a sending calculator loads
in the form frame, like a form block (`findFormBlock` / `renderFormFrame` accept it). Without a
form key, or with sending off, it's just the calculator. In the builder it's a non-sending
preview; question labels, the small print and the button are editable on the page, and the panel
shows the price with the starting answers.

### Templates

Ready-made pages, blocks and styles (`src/lib/site-templates.ts`). Pages and blocks are filled in
from what the site already has: the business name, the about text, the services with their
one-liners, the questions, the steps and the owner's photos (`TemplateContext`, built from the
builder's view). They never invent claims. When the site lacks something, that part is left out,
or the block waits for it the usual way (a gallery with no photos says "Add at least one photo").

- **Add page** opens a picker (`AddPageDialog`). The choices:
  - **Blank page**
  - **About us**: story, a photo with the service list, how we work, a button band.
  - **Services**: a card per service, steps, questions, a button band.
  - **Contact**: the contact block and a message form; no quote form at the bottom.
  - **Landing page**: for ads and flyers. The first service beside a photo, with a button to the
    page's own form, then services, questions and the form.
  - **Questions**: every question, the first one open.
  - **Our work**: a gallery of up to 24 photos.

  Each page gets fresh block ids and its own address (`pageFromTemplate`).
- **Add block → Ready-made** (`SECTION_PRESETS`): ten blocks that come styled and filled in.
  - Your services, How it works, Questions.
  - Photo banner: the first photo behind a dimmed heading and a quote button.
  - Recent work (six photos), About us beside a photo, Scrolling services.
  - Call to action with a wave, Message form, Find us.

  A ready-made block whose content the site doesn't have yet is greyed out, with the reason shown.
- **Style → Ready-made styles** (`STYLE_PRESETS`): six one-click combinations of look, main
  colour, button colour, fonts, button shape, corners and motion (Truck door, Fresh and friendly,
  Upscale, Modern, Warm and local, Bold signage). Each one replaces the site's style; Undo puts
  the previous style back.

Everything a template makes is ordinary blocks and settings. Nothing stays linked to the template.

### Galleries and photos

- **Styles** (`gallery.style`):
  - `grid`: the look's grid of photos cropped to the same shape. Captions sit over the bottom of
    each photo.
  - `masonry`: whole photos in 2–6 columns (two on phones). Captions go under each photo.
  - `slideshow`: one photo at a time in a scroll-snapping strip. Swiping works without script.
    It has arrows, dots and the arrow keys, and is marked up as a carousel for screen readers.
    `autoplay` moves it on every 5 s. Autoplay pauses under the pointer, while focused and on
    hidden tabs, and never runs for reduced motion or in the builder.
- **Viewer** (`lightbox`, on by default): each photo is a link to itself, so without script it
  just opens the photo. `GALLERY_SCRIPT` opens it full screen instead, with:
  - its caption and "n / total";
  - previous and next by button, arrow key or swipe;
  - Escape, the close button or a click outside to close.

  Focus stays inside the viewer and returns to the photo when it closes. The page doesn't scroll
  behind it. In the builder photos aren't links, so a click selects the block.
- **Captions** (`BlockImage.caption`, ≤ 140): set per photo in the gallery panel.
- **Crop points** (`BlockImage.focus` and the layout's `bgFocus`, `{ x, y }` in % from the left
  and top): the part of a photo to keep in view when the page crops it.
  - Rendered as `object-position` on cropped photos and `background-position` on background
    photos.
  - Set by clicking (or using the arrow keys) on the whole photo in `FocusPicker`: a gallery
    photo's "Crop", a block's background photo, and the top-of-page photo the owner chose.
  - The middle (50, 50) isn't stored.

The script is only added to pages with a viewer or a slideshow (`usesGallery`).

### Pop-up and floating button

Two more site-wide parts (`settings.parts.popup` and `settings.parts.float`). Each one is set
from its row under the header and footer in the builder, and parsed by `parseSiteParts`.

- **Pop-up** (`SitePopup`): a heading (≤ 80, highlights allowed), optional text (≤ 300), photo and
  button.
  - **When it opens:**
    - `delay`: 2–60 s after the page opens.
    - `scroll`: 10–90 % of the way down.
    - `exit`: when the pointer heads for the top of the browser. Touch screens have no pointer,
      so there it opens after 30 s.
  - **How often** one visitor sees it:
    - `once`: once ever (localStorage).
    - `visit`: once per visit (sessionStorage).
    - `week`: again after 7 days.
  - The storage key is a hash of the wording, so changing the pop-up shows it again.
  - It shows on every page, or the home page only (`homeOnly`). `off` keeps it but stops it
    showing.
  - It's a real dialog (`POPUP_SCRIPT`): focus moves in and stays there. Escape, the close
    button, a click outside or its own button close it, and focus goes back. It doesn't open
    over the photo viewer.
  - In the builder it never opens by itself (`data-editor`). "Show it in the preview" sends
    `play` with `@popup`, which calls `window.__evdPop(true)`.
- **Floating button** (`SiteFloat`): a round button in the bottom left or right corner of every
  page.
  - **Kinds:**
    - Call (`tel:`) and Text (`sms:`): need the business's phone. Without one the button
      isn't drawn, and the panel says so.
    - Get a quote (`#quote`, else the home page's form).
    - A link (checked like any block link).
  - Optional wording (≤ 30). It can be limited to phones or to computers.
  - On phones it sits above the Call / Get a quote bar.

The CSS and the script are only added to pages that have one.

### Tracking

`settings.parts.tracking` (`SiteTracking`) is set from the **Tracking** row in the builder. It
holds only ids, each checked against its exact shape (`TRACKING_PATTERNS`) when it's saved:

- Google Analytics 4: `G-…`.
- Tag Manager: `GTM-…`.
- Meta Pixel: digits.
- Search Console and Bing verification codes.

The panel accepts the whole snippet or meta tag the owner's account gives them and pulls the id
out of it (`extractTrackingId`).

- **Verification**: `google-site-verification` / `msvalidate.01` meta tags on every page.
- **Tags** (`TRACKING_SCRIPT`, configured by `window.__evdTags`): the standard gtag.js, GTM and
  fbevents loaders, with PageView. They're never added in previews or the builder.
- **Events**:
  - A sent quote form or form block calls `evdLead(form)`: Meta `Lead`, GA4 `generate_lead`
    and GTM `evd_lead`.
  - A `tel:` or `sms:` tap sends Meta `Contact`, GA4 `click_to_call` / `click_to_text` and GTM
    `evd_contact`.
  - On a business's own domain the forms are frames on our host. Their success messages (the
    quote form's `evform:submitted`, the form block's `{evdForm:1, lead}`) count only when they
    come from the app's origin.
- **Ask first** (`consent`, only with a tag set): a small notice with OK / No thanks. The answer
  is kept in localStorage (`evd-consent`), and nothing loads until OK.

### Posts

A small blog, written in the builder (`settings.posts`, `SitePost`, `src/lib/site-posts.ts`;
cleaned by `parsePosts`). The posts list page's title and intro are in `settings.blog`.

- **A post** has:
  - a title and an address under `/posts/` (unique; a clash gets "-2");
  - a date (newest first on the site) and a summary;
  - an optional cover photo, with a crop point;
  - its text, an optional description in Google, and Draft / Published.

  Up to 40 posts of up to 12,000 characters each. They're saved with the rest of the builder,
  but not kept in versions, so versions stay small and loading a version never undoes a post.
- **Text formatting** (`renderPostBody`, everything escaped first):
  - `## ` and `### ` headings;
  - `- ` and `1. ` lists and `> ` quotes;
  - `**bold**`, `*italic*` and `==highlight==`;
  - `[links](…)`: https, `#section`, `tel:` and `mailto:` only;
  - a photo on its own line as `![description](https://…)`.

  The editor has a toolbar for these (`applyPostFormat`) and an "Add a photo to the text"
  button.
- **Pages** (`postPages`). These exist once a post is published; drafts only show in the
  owner's previews, marked and noindex.
- **Scheduling.** A published post dated in the future is *scheduled* (`postStatus`): it stays
  off the list, its page, the feed, the sitemap, the Latest posts block and the menu's Posts
  link until midnight Eastern time on its date (`todayInZone`, America/Toronto), then goes live
  by itself on the next page load. Nothing runs on a timer: every render compares the date with
  today there. In the builder it's marked Scheduled (the list, the post's switch line and the
  Posts row's counts) and the preview shows it like a draft.
  - `/posts`: cards and the quote form. Blog JSON-LD, and the RSS feed advertised.
  - `/posts/<post>`: date, reading time, cover, text, a link back to the list, "More posts"
    and the quote form. BlogPosting JSON-LD, with the cover as the share picture.
  - `/posts/feed.xml`: RSS 2.0 of the 20 newest (`postsFeedXml`).
  - `posts` is a reserved page address. The sitemap lists the list page and each post with its
    own date.
- **Getting people there**: the **Latest posts** block (`posts`), which is drawn only once
  there's a live post (a note in the builder until then), and a **Posts** menu link
  (`kind: "posts"`), left out until a post is live.
- **Write a draft for me** (`/site/ai`, `mode: "post"`, `writeSitePost`): a title, summary and
  350–700 words in the posts' formatting, from the owner's topic and the business facts, under
  the same no-inventing rules. It's cleaned like a saved post.
- **Serving**:
  - The app's routes are `/s/<slug>/posts` and `/s/<slug>/posts/<post|feed.xml>`.
  - On the pages host, `pagesRewritePath` passes `/<slug>/posts/…`.
  - On a business's own domain, the sites-edge Worker forwards `/posts/<post>` and
    `/posts/feed.xml`. **The Worker must be redeployed** (`npm run job:cloudflare-sites-setup`)
    before post pages work on own domains; until then those links go to the home page.
- **In the builder**: the **Posts** row opens the list of posts, and the preview shows the list
  page or the post being written.

### Redirects and page not found

`settings.redirects` (`SiteRedirect`, `src/lib/site-redirects.ts`) and `settings.notFound` are set
from the **Redirects** row.

- **Redirects**: up to 150 old addresses, each sent to a page of this site (home, any page, the
  posts list or a post) or an http(s) address with a **301**.
  - Old addresses are normalised the way requests are matched (`normalizeRedirectPath`):
    - just the path of a pasted whole address;
    - decoded, lowercase, single slashes, no trailing slash, no query or `#`;
    - `..` refused.
  - The first redirect for an address wins, and one to itself is dropped. A page the site has
    always wins over a redirect (the panel says so).
  - **Paste a list** takes "old new" lines (space, tab, comma or `->`) and leaves the lines that
    didn't work in the box.
- **Page not found** (`SiteNotFound`, optional):
  - What it shows: the owner's heading and line, Call and Get a quote buttons, and links to home,
    their pages, the service pages and the posts (`renderSiteNotFoundPage`).
  - It's served with a 404 and noindex. While the panel is open with it on, the builder's preview
    shows it.
  - **Off** (the default), nothing changes: on a business's own domain a missing address still
    goes home, and on the pages host it's the neutral 404.
- **How a missing address is answered** (`serveSite` → `loadSiteMiss`, only after the page lookup
  fails, so ordinary pages cost nothing extra):
  - a matching redirect → 301 to its absolute address under the site's public address (the own
    domain when it's live);
  - else the not-found page, if on → 404, marked `x-everdoer-not-found-page`;
  - else the neutral 404.
- **Getting the address to the app**:
  - One-segment addresses use the page route.
  - Deeper ones go to `/s/<slug>/path.lookup?p=` (the dot means no page can take it). On the
    pages host, `pagesRewritePath` sends them there.
  - On a business's own domain, the sites-edge Worker forwards them there too. Obvious probes
    (`.php`, `wp-`, `.env`, `.git`…) still go straight home without asking. The Worker passes
    redirects through, and a 404 that isn't the marked page still goes home, as before.
  - **The Worker must be redeployed** (`npm run job:cloudflare-sites-setup`) for this on own
    domains.

### Your uploads

Images uploaded in the builder (`block-<uuid>.jpg` under the company's folder in the public
`site-images` bucket) used to be one-offs: removing a photo from a block left the file behind,
and the same photo had to be uploaded again for another block. Now:

- **Reusing.** Every image picker (blocks, backgrounds, the top of the page, posts, the pop-up)
  has **Your uploads** next to "Use one of your photos": a grid of everything uploaded, newest
  first; one click puts it in. The list loads the first time a picker or the panel asks
  (`GET …/site/images`, owners/admins) and the screen keeps it; a new upload joins the front.
- **Tidying.** The **Your uploads** row opens a panel listing each upload as *On your site* (the
  saved content uses it anywhere: draft, published, a post, the pop-up, or a saved version),
  *In your changes* (only the unsaved draft does) or *Not used*. Only *Not used* ones can be
  picked; "Delete N images" asks once more, then `PATCH …/site/images {action:"delete-uploads",
  paths}` (≤ 100). The server (`deleteBlockImages`) only touches this company's own `block-`
  files and re-checks the saved content (versions included) first, keeping anything it finds and
  saying so; deleting is permanent.

`listBlockImages` lists up to 500 (one storage page, newest first); logos, the business's photos
and tab icons are managed in Settings and never listed here.

### Site checkup

The **Checkup** button in the toolbar (`siteCheckup`, `src/lib/site-checkup.ts`) re-checks the
draft on every change. Its badge counts what's to fix (red), or the tips when nothing's broken.
Each item says where it is and has **Go there**, which opens that block, page, post or panel
(switching page if needed).

- **To fix**:
  - blocks that show nothing yet (they're left off the site);
  - buttons and menu links to a `#section` that isn't on that page (a home-page section from
    another page included);
  - menu links to hidden pages;
  - published posts with no text;
  - redirects to a page that's gone.
- **Tips**:
  - photos with no description (blocks, the top photo, post covers);
  - pages with no line under the title (it's their Google description);
  - Google titles over ~60 characters;
  - no tab icon or share picture (when there's no logo or photo to fall back on);
  - published posts with no summary;
  - a Posts menu link with nothing published yet;
  - a pop-up that opens in under 5 seconds.

Hidden blocks and pages aren't checked.

### Editing comfort

- **Keyboard shortcuts** (the keyboard button lists them, or press ?): ⌘/Ctrl+S save, ⌘Z / ⇧⌘Z
  undo and redo, ⌘C / ⌘V copy and paste a block, ⌘D duplicate, Delete, Alt+↑/↓ move, Esc
  close the panel. They work in the panels and on the page preview (`PREVIEW_SCRIPT` forwards them
  as `{type:"key"}` while the owner isn't typing on the page); in a text field only Save and Esc.
- **Copy and paste blocks** between pages, even between sites: a copied block waits in this
  browser (`BLOCK_CLIPBOARD_KEY`), "Paste block" or ⌘V puts it below the selected block with a new
  id (`pasteBlock`; built-in sections can't be pasted). The server re-checks it on save.
- **Show on phones or computers only** (Layout → Show on, `layout.hideOn`): hidden with a 720 px
  media query. In the preview such a block shows faded instead, so it can still be picked.
- **Unsaved changes backup:** the draft is kept in this browser while it differs from what's
  saved (cleared on save). Opening the builder again within 14 days offers "Bring them back".
- **Earlier versions:** each builder save keeps the state before it in `content.versions`
  (`keepVersion`, newest first, at most 10 and about 600 KB, kept across rebuilds). The history
  button lists them; `GET …/site/versions` returns the drafts and loading one is an ordinary undo
  step: nothing changes on the live site until the owner saves.

### AI writing help

- **On text fields** (block headings, text, answers, feature lines): an "AI" button rewrites
  what's there (better, shorter, longer, friendlier, more professional, fix spelling) or, for an
  empty field, writes it from a sentence. The answer replaces the text as an undo step.
- **Write a block with AI** (top of Add block): text, features, questions, call to action or
  scrolling text, drafted from one sentence. Never reviews, numbers or pricing (it would have to
  invent them).
- **Server:** `POST …/site/ai` (owners/admins, `site_ai_write` rate limit: 40 an hour per
  company, metered with `recordAiUsageSafe`, 503 without `ANTHROPIC_API_KEY`). `site-writer.ts`
  gives the model the site's `copywriterFacts` (no prices) and the same no-inventing rules as the
  site copywriter: no years, licences, insurance, guarantees, prices, reviews or numbers unless
  the facts or the owner's own words say so. Answers are schema-checked; drafted blocks go through
  `parseSiteBlocks` before the builder sees them, and saving re-checks everything as usual.

### On phones

Below 900 px the same editor (same state, undo, preview and saving) is laid out in one column:

- Top bar: back, name and status, undo/redo, **Publish** (or Save).
- A row with the page picker (Home, each page, "+ Add a page"), Page settings (on a page),
  Menu, and a **Blocks / Preview** switch.
- **Blocks**: the list with bigger touch targets, the eye always shown, and up/down arrows on
  every row. Dragging the handle starts after a short press (150 ms) so swiping still scrolls.
  **Add block** at the bottom opens the block types in a bottom sheet.
- **Preview**: the page full-width; tapping a block opens its editor.
- The block editor, Page settings and Menu open as a sheet from the bottom (92% of the screen),
  with inputs at 16 px so phones don't zoom in on focus.

## Pages and menu

**The owner's pages** (`settings.customPages`, `parseCustomPages`): up to 10, each with a title,
an address (`path`, from the title if empty), a description for search results, the quote form
on or off, live or hidden, and its own blocks (custom blocks only: the six built-in sections stay
on the home page).

- Served at `/<site>/<path>`, and `https://their-domain/<path>` (the edge Worker already forwards
  one-segment paths). They're in `sitePages` as `kind: "custom"`, so the sitemap, page stats and
  the owner preview (`?page=`) include them.
- Generated service and town pages claim their addresses first, so their URLs never move; an
  owner page that clashes gets `-2` (the builder shows where it actually lives). Price pages
  (business has its own website) still get no generated pages, but do get the owner's.
- Hidden pages aren't served (404), aren't in the sitemap and drop out of the menu. The builder
  still previews them.
- The page: a short header (breadcrumb, title, description) in the look's hero style, its
  blocks, then the quote form. Without the form, a "#quote" button goes to the home page's form.
  Meta: `<title>` "Title | Business", the description (else the first text on the page), canonical,
  BreadcrumbList JSON-LD.

**The menu** (`settings.menu`, `parseSiteMenu`): null means no menu, so every existing page
is unchanged. Up to 8 links: Home, one of the owner's pages, or any link (block link rules). It
shows in the top bar of every page, home, service, town and owner pages, with the current page
marked `aria-current`. On phones it becomes a scrollable row under the logo. An `#anchor` link
on another page points at the home page's anchor. Deleting a page drops its menu links.

**In the builder:** a Pages list above the blocks (Home, each page, Add page, Menu). The
selected page's blocks are edited the same way; Page settings and Menu open in the right panel.
Undo covers pages and the menu too. Save sends `{ blocks, customPages, menu }`; the preview
sends the same draft plus `page` (an id).

Not yet: block images aren't cleaned out of storage when a block is deleted; the old Sections
card in Settings still works alongside the builder (it moves only the built-ins).
