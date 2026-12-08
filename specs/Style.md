# Festival UI style

Use this specification when adding or revising Festival UI. It defines the shared visual patterns, interaction behavior, and route-specific examples. The app implements these patterns with shared styles in `packages/frontend/src/styles.css`, parent layout styles in `parent-registration.css`, and theme overrides in `high-contrast.css`.

## Foundation

The interface is editorial and warm: a serif typeface, dark blue-black ink, a cream-paper background, softly translucent white panels, restrained shadows, and muted gold, green, and terracotta status colors. Prefer the existing `--bullet-*` tokens to new raw colors.

```css
:root {
	--bullet-ink: #1f2431;
	--bullet-soft-ink: rgba(31, 36, 49, 0.7);
	--bullet-paper: #f7f4ee;
	--bullet-panel: rgba(255, 255, 255, 0.82);
	--bullet-panel-border: rgba(31, 36, 49, 0.12);
	--bullet-accent: #303240;
	--bullet-accent-strong: #2a2c40;
	--bullet-gold: #b6872c;
	--bullet-error: #b94d36;
	--bullet-success: #1f7a57;
	--bullet-shadow: 0 24px 60px rgba(31, 36, 49, 0.12);
	--bullet-radius: 18px;
	--bullet-serif: "Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, serif;
}
```

- Use `--bullet-ink` for primary text and `--bullet-soft-ink` for supporting text.
- The page background is a cream vertical gradient (`#fdfaf3` to `#efe8da`) with subtle blue and gold radial highlights; do not replace it with a flat white or dark surface.
- Use the serif stack for all interface text. Use UI monospace only for technical values such as Shopify identifiers.
- All elements use `box-sizing: border-box`.
- Links are `--bullet-accent-strong`; preserve the browser-default underline unless a component explicitly removes it.
- Inline `code` is slightly smaller, with a pale blue background and a 6px radius.

## Layout and type

- The main `.shell` is centered, `1100px` wide at most, and has `2.5rem 1.25rem 4rem` padding.
- Primary layouts use CSS grid with `1rem`–`1.5rem` gaps. Use flex only for inline control groups and headers.
- The masthead and organization heading use large serif headlines (`clamp(2.4rem, 4–5vw, 4.5rem)`) with tight leading. The membership heading is `2rem`; smaller section headings generally retain their browser/default scale unless a component rule specifies otherwise.
- Use `.eyebrow` for metadata above a title: uppercase, `0.76rem`, `0.18em` tracking, and `--bullet-accent-strong`.
- Use `.lede`, `.muted`, `.identity-email`, and other secondary copy in `--bullet-soft-ink`.

## Surfaces and corners

The UI deliberately mixes compact utility corners with softer prominent surfaces; do not normalize every element to one radius.

| Surface | Treatment |
| --- | --- |
| Panel, banner, identity card | Translucent white panel, `1px` panel border, `backdrop-filter: blur(18px)`, shared shadow, 18px radius |
| Forms, navigation, ordinary rows | White/translucent surface with subtle border; normally 12px radius |
| Product cards, alerts, compact result cards | 8px radius |
| Buttons and compact header controls | 4px radius when carrying the `.button` class |
| Status badges, dots, spinners, destructive icon buttons | Fully pill/round (`999px`) |
| Neutral listing-table icon buttons | Compact square with 8px corners |
| Modal card | 22px radius |

Use `.panel` for a general padded surface (`1.4rem` padding), `.hero-panel` for a large introductory panel with a faint blue-and-gold overlay, and `.banner` for a padded message surface. Success and error banners use white text on green and terracotta gradients respectively.

## Controls

- Native buttons default to a dark `--bullet-accent` to `--bullet-accent-strong` diagonal gradient, white text, a generous `0.9rem 1.25rem` padding, a soft blue shadow, and a pill radius.
- App buttons rendered through `Button` receive the `.button` class and therefore use a 4px radius. This is the standard for product and workflow actions.
- `.secondary-button` is transparent with ink text, a subtle border, and no shadow. `compact-header-button` adds compact padding and a dark ink fill with white text.
- Disabled buttons are gray (`#9ca3af`), retain light text, remove the shadow, and show `not-allowed` cursor behavior.
- Inputs and selects span their container, have 12px corners, a subtle ink border, and an almost-opaque white fill. Invalid inputs use the terracotta error border and focus ring; read-only inputs use muted text on a cool gray fill.
- Forms use `.field` with a `0.4rem` gap. Keep field errors beside the affected input and use the semantic error color.

### Row actions and help

- Use a native button with a recognizable icon for repeated actions such as Edit. A compact pencil leaves more room for names and status in each row. Give the button a record-specific accessible name such as “Edit Ava Chen” and hide the pencil glyph from assistive technology.
- Use a neutral `.secondary-button` for a pencil in a listing table. The membership and performer tables use a control about `2.25rem` square with 8px corners, a subtle border, dark ink, and visible keyboard focus. Reserve the round terracotta `.icon-button` for destructive actions.
- Keep visible text for actions with distinct outcomes, including **Register**, **Join Waitlist**, and **View registration**. Keep the submit action and **Cancel** visible in inline Add and Edit forms. Use a submit label that names the action, such as **Add Performer** or **Save changes**.
- Use the shared `HelpTooltip` for short supplementary explanations. Put its trigger immediately beside the label or status it explains. Give it a descriptive accessible name and link it to a unique `role="tooltip"` with `aria-describedby`. Support pointer, touch, keyboard, and Escape dismissal. Keep essential instructions visible in the page. When a tooltip sits inside a table, account for overflow so the text and focus ring stay visible at the table and viewport edges.

## Semantic color

| Meaning | Primary treatment |
| --- | --- |
| Success / active | `--bullet-success` (`#1f7a57`); pale green backgrounds for rows and diagnostics |
| Error / rejected | `--bullet-error` (`#b94d36`); pale terracotta backgrounds or white-on-terracotta banner |
| Warning / needs review | `--bullet-gold` (`#b6872c`); pale gold background; dark gold `#735710` for white-text badges |
| Processing / informational | `--bullet-accent` with pale blue background |
| Neutral / unavailable | `#6b7280` |

Membership cards express state with a 5px colored left border and a matching pill badge. Status dots and division badges follow the same mapping. Do not use a color alone where a textual status is already available.

## High contrast

The header’s **High contrast** switch applies `html.high-contrast` to the same UI. Both themes share the same layout, controls, labels, and workflows. The switch exposes its state with `aria-checked`. The app restores the choice from local storage before first paint, and the switch still works for the current page when storage is unavailable.

- Use the shared tokens for foregrounds, surfaces, and borders so components follow the active theme. High contrast uses a black `--bullet-paper` canvas, dark `--bullet-panel` surfaces, white `--bullet-ink` text, light gray `--bullet-soft-ink` secondary text, and cyan `--bullet-panel-border` outlines. Use visible borders and dividers to establish structure where the light theme relies on shadows.
- Put component-specific overrides under `html.high-contrast` in `packages/frontend/src/high-contrast.css`. Keep the early canvas and dark `color-scheme` in `packages/frontend/index.html` so the first paint matches the saved theme and native controls can use the dark appearance.
- Use the shared semantic fills, text, and borders for neutral, success, warning, and error states. Keep the state legible in text and to assistive technology. For example, green `Age` remains “Age verification current” and red `NA` remains “Age verification needed”.
- Keep the shared amber focus outline of 2px with a 2px offset. Ensure it stays visible around icon buttons, links, scrollable tables, and form controls. Keep selected, disabled, read-only, and invalid states distinguishable through their borders, fills, and accessible state.
- Check table headers and row dividers, tooltips, inline errors and hints, input values, and native picker icons against their own backgrounds. For Birthdate, keep the `mm/dd/yyyy` hint readable below the field before and after selection.

## Badges

A badge is a compact notice that communicates a state. Use the shared `.badge` class with a semantic modifier. The base class uses `0.3rem 0.55rem` padding, a `999px` pill radius, and `0.82rem` bold text. The modifier supplies its fill and text color.

```css
.badge {
	padding: 0.3rem 0.55rem;
	border-radius: 999px;
	font-size: 0.82rem;
	font-weight: 700;
}

.badge-active { background: var(--bullet-success); color: white; }
.badge-inactive { background: #6b7280; color: white; }
.badge-processing { background: var(--bullet-accent); color: white; }
.badge-review { background: #735710; color: white; }
.badge-rejected { background: var(--bullet-error); color: white; }
```

Use a concise state label such as “Active”, “Processing”, or “Needs review”. Give abbreviated badges a full accessible equivalent. Keep interactive actions in their own controls.

## Listing tables

A listing table presents comparable records in aligned columns so people can scan multiple rows consistently. The admin membership and account performer tables are examples of this shared pattern.

- Use `div` and `span` elements with `.listing-table`, `.listing-table-header`, and `.listing-table-row`. Give the table an accessible name from its section heading with `aria-labelledby`. Use `role="row"`, `role="columnheader"`, and `role="cell"` for the grid structure, with native controls inside cells.
- Start with a transparent surface, a 1px panel border, and 12px corners. Use the same grid template for header and data rows. The base rows use `0.7rem 1rem` padding and a `0.75rem` gap. Header labels use `0.78rem` bold uppercase text against a soft fill.
- Use inset horizontal dividers and a faint hover shadow. Keep row spacing, fills, and alignment stable on hover. Separate columns with spacing and alignment. Keep row and cell surfaces visually continuous with the enclosing panel.
- Let name and detail cells wrap with `min-width: 0` and `overflow-wrap: anywhere` where needed. Keep status and action columns compact. Allow badges or action groups to wrap when their labels require it.
- Label loading, empty, and failed states explicitly. When an empty message or editor is inside the table, put it in its own row with a cell whose `aria-colspan` equals the column count and whose layout spans the full width. Use `aria-busy` while the listing loads.
- Fit compact tables within the viewport by tightening gaps and wrapping cell text. For genuinely wide reports, contain horizontal scrolling in a labeled, keyboard-focusable wrapper and tell users how to reach offscreen columns. Keep the page itself free of horizontal scrolling and keep tooltip content and focus indicators visible.

```html
<h2 id="performers-title">Your performers</h2>
<div class="listing-table customer-children-table" role="table" aria-labelledby="performers-title">
  <div class="listing-table-header" role="row">
    <span role="columnheader">Name</span>
    <span role="columnheader">Age Verification</span>
    <span class="customer-children-edit-column" role="columnheader">Edit</span>
  </div>
  <div class="listing-table-row" role="row">
    <strong role="cell">Ava Chen</strong>
    <div class="customer-child-status" role="cell">
      <span class="badge badge-active">
        <span aria-hidden="true">Age</span>
        <span class="sr-only">Age verification current</span>
      </span>
      <!-- Render the shared age-verification HelpTooltip here. -->
    </div>
    <div class="customer-children-edit-column" role="cell">
      <button class="secondary-button customer-children-edit" type="button"
        aria-label="Edit Ava Chen" aria-expanded="false">
        <span aria-hidden="true">✎</span>
      </button>
    </div>
  </div>
</div>
```

### Native report tables

Keep native `<table>` markup for existing reports and schedules such as My Registrations. Give the table an accessible name, use `<th scope="col">` for column headings, and keep Details and Hide details as text controls. Expanded details belong in the next `<tr>`, with its `<td colspan>` covering all columns. Use a table-local scroll wrapper to preserve the page width on narrow screens.

## Inline forms

Prefer inline forms for routine additions and edits in a listing. Inline placement keeps the trigger and record in context at different viewport widths.

- Open Add directly below its button or section heading. Put a full Edit form in a full-width sibling row immediately below the selected record. Keep the selected row visible above its editor. Use one shared form and show at most one editor at a time. A compact single-field edit can stay in its own cell, as in the admin membership table.
- Use a heading that names the action, associated labels, and a consistent form surface. The performer form uses panel fill, `1rem` padding, and `0.85rem` gaps. A standalone Add form has a subtle border and 12px corners. An Edit form uses the table width and shares its row divider and outer corners.
- On each trigger, expose `aria-expanded` and point `aria-controls` at the visible form while it is open. Move focus to the first field without scrolling the page. When the field is outside the viewport, scroll only far enough to reveal it. If switching editors removes content above the new trigger, preserve that trigger’s viewport position where possible.
- After a successful save or when the user selects Cancel, collapse the editor and return focus to its trigger, including the same pencil after a rename. Update a saved row in place. Keep feedback from moving the trigger unexpectedly. If focus returns to a trigger outside the viewport, reveal it with the smallest scroll needed.
- During a save, mark the form `aria-busy`, show progress such as “Saving…”, make inputs read-only, and disable the submit button, Cancel, and actions that switch that editor. If the save fails, keep the editor, entered values, and an accessible error visible. Re-enable the submit button and Cancel for retry or dismissal.
- Use a modal dialog when the task requires modal focus, such as confirming a destructive action. Keep contextual help available through the small help tooltip.

### Date fields

- Use a labeled native `type="date"` input so users can type a date or open the browser’s calendar picker. For Birthdate, show the literal `mm/dd/yyyy` below the field as persistent supporting text, including after selection. Link that text with `aria-describedby`. Keep the browser’s native date presentation and submit its ISO calendar date value.
- For an existing performer with current age verification, leave Birthdate blank and optional. Put a green check to the left of the label, provide an accessible explanation of the check, and show italic `(optional)` beside the label. A blank date keeps current verification when saving name changes. Require Birthdate when adding a performer or when current verification is missing.
- Keep inline registration age verification tied to the selected performer. **Confirm Birthdate** is the form’s sole action. Disable it and show **Verifying…** while the request is pending. Preserve that performer’s date on failure and keep other performers’ drafts intact when switching during verification. On success, clear only the submitted date if it still matches that performer’s draft.

```html
<label for="performer-birthdate">Birthdate</label>
<input id="performer-birthdate" name="birthdate" type="date"
  aria-describedby="performer-birthdate-format" required>
<small id="performer-birthdate-format" class="muted">mm/dd/yyyy</small>
```

## Registration and performer examples

- **Account performers (`/org/:shortname/account/children`).** Use **Name**, **Age Verification**, and **Edit**. Give Name the remaining width, Age Verification a `5rem` to `10rem` track, and Edit a centered `2.25rem` track. At `640px` and below, use a `6rem` status track and a `0.5rem` column gap. Show green `Age` for current verification and red `NA` otherwise. Use the shared success and error badge treatments in both themes, with accessible text such as “Age verification current” or “Age verification needed”. Put the help icon immediately to the right of the badge. Add opens below its button, and the pencil opens the shared form below its row. Prefill First Name, Family Name, and optional Nick Name when editing. Preserve embedded nickname quotes and leave the stored display name intact during an age-only save.
- **Festival registration workspace (`/org/:shortname/festival/:festival/register`).** When updating class results, use the listing-table pattern for **Class**, **Status**, **Age range**, **Pieces**, **Duration**, **Price**, and **Action**. Keep the Performer, Division, and Registered Teacher selectors and their existing effect on the class results. Place eligibility explanations with the relevant class. Keep **Register**, **Join Waitlist**, and **View registration** as text and preserve the existing status-only rows and destinations. Keep age confirmation inline in the selected performer context. Performer Add and Edit belong to the account page. The class-detail and cart views retain their own workflow.
- **My Registrations (`/org/:shortname/account/classes`).** Keep the native report scoped to one authorized role at a time. When more than one role is available, show Parent, Teacher, and Accompanist tabs for the authorized roles and indicate which is selected. Apply the Festival filter within the selected role. “All festivals” means all festivals for that role in the current organization. Parent groups use performer headings, and parent editing actions stay in the Parent view. A future performer filter belongs in the Parent view and uses stable performer IDs.

## Major components

- **Organization landing:** Present festival items as unbordered translucent rows with 12px corners. Audience links are bold, large role banners with an 18px radius and shadow: teachers blue (`#4459d6`), parents terracotta, volunteers green, accompanists gold.
- **Navigation:** The organization side navigation is a sticky, translucent 13.5rem panel. Compact navigation links use 6px corners; its collapsed state is 4.25rem wide and hides labels and section headings.
- **Membership purchasing:** Use responsive product cards (`minmax(240px, 1fr)`), 8px corners, and 1.2rem padding. Checkout content is centered and no wider than 640px, with horizontal dividers between summary, steps, and actions.
- **Customer memberships:** Use 12px translucent cards, a 5px semantic left border, grid-based details, and a pill badge. Section headers and card headers stack on small screens.
- **Administration:** Admin child routes use the shared `.application-page-layout > .application-page-content.admin-page-content` structure. Its direct content children are semantic `<section>` or `<details>` elements with `class="panel flow-panel"` (additional component classes are allowed). The panels stack vertically with a `0.85rem` gap, share a visible width of `min(760px, 100%)`, and leave the page background visible between their rounded 18px surfaces. `.flow-panel` is a grid with a `0.85rem` gap. On hover-capable devices, a direct admin flow panel scales to `1.005` and receives a darker shadow; disable that transition when reduced motion is requested. Prefer `grid` for list rows, settings values, and the two-column membership list/create form within a panel. Use green and gold fills to distinguish accepted/active from pending state. Place the least-frequent workflow, **Settings**, last in the three-column dashboard grid (bottom right at wide sizes).
- **Admin memberships:** Keep the membership list and create-Teacher-Membership form together in one flow panel; render the Accompanist division policy as a following, separate flow panel.
- **Admin divisions:** Each header, status, history note, creation form, and configured-divisions list is a direct flow panel. The configured-divisions panel may use `.division-list-panel` in addition to `.panel.flow-panel`; its division rename input is visually limited to `min(40ch, 100%)`.
- **Admin settings:** Present Organization Timezone and Registration Age Cutoff as separate flow panels. Registration Age Cutoff uses a native date picker and concise text inside the fieldset explaining that registrants’ ages are calculated as of the selected date.
- **Modal:** Overlay the page with `rgba(31, 36, 49, 0.42)` and center a blurred, 22px card. Authentication action stacks are full width.

## Responsive behavior

- At `760px` and below, membership administration layouts and controls become a single column; metadata aligns left; prerequisites stack vertically.
- At `720px` and below, mastheads, administration card grids, user/festival rows, and settings values become single column. Organization headers and welcome boxes stack vertically. Full-width secondary actions are used where their header stacks.
- Preserve the side navigation and shell structure; narrow layouts reduce gaps rather than removing page hierarchy.

## Implementation rules

- Put shared styles in `packages/frontend/src/styles.css`, parent shell rules in `parent-registration.css`, and high-contrast overrides in `high-contrast.css`. Reuse classes and tokens where they fit.
- Do not introduce Skeleton theme tokens, a `data-theme` dependency, a sans-serif replacement, generic utility-framework colors, or a new global radius scale.
- Keep decoration restrained: translucent panels, fine borders, sparse shadows, and the existing blue/gold highlights are the visual signature.
- Match component-specific radii and fills instead of relying on the global native-button default.

## Review checklist

- Check the normal desktop and narrow mobile layouts. Verify aligned columns, long names or status text, and access to every action without page-wide horizontal overflow.
- Use the keyboard to open an editor mid-page, move between its controls, and Save or Cancel. Verify focus returns to the same row and the viewport moves only when necessary.
- Check loading, empty, error, and saving states. Verify a failed save preserves the draft and that controls are available again after it settles.
- Use the header switch to review the changed UI in both themes at desktop and mobile widths. Check badge labels, keyboard focus, help text, optional labels, and the native calendar control. Confirm the date format hint remains visible after selection. For changes to theme activation, reload in each theme and verify the saved choice and first paint.
