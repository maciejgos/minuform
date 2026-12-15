# Quiet Editorial

Quiet Editorial is the approved direction for Minuform on macOS and web. Warm paper-like surfaces, charcoal type, fine rules and a single coral accent carry the interface. Use proportion and rhythm for the Bauhaus influence. Keep the active timer as the strongest visual element and let text and dividers organize the remaining content.

## Brand identity

- The coral block-and-half-disc is the primary Minuform mark. Use the [canonical SVG](../assets/brand/minuform-mark.svg) for the web, README, macOS app surfaces and future Companion branding. The [transparent 2048 × 2048 PNG](../assets/brand/minuform-mark-2048.png) is the raster export.
- Use the lowercase **minuform** wordmark without a period in brand lockups and **Minuform** in prose, accessible labels and system menus. Use the same mark geometry in light and dark appearances. The brand coral is `#DE7058`. Use the semantic palette below for interface controls and tracking states.
- Use the [monochrome template](../assets/brand/minuform-mark-template.svg) for the macOS status item and check the gap at actual menu-bar size in both appearances. Derive the Dock icon and favicon from the same silhouette.
- The [mockup archive](mockups/) captures the original explorations, including the circular clock, Companion symbol and differing wordmark treatments. Apply this specification when implementing those surfaces.

## Reference palette

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | #FAFAF8 | #202320 |
| Sidebar | #F4F5F1 | #252925 |
| Primary text | #252924 | #F4F5F0 |
| Muted reference | #92978F | #A0A79F |
| Hairline | #E6E8E1 | #3A3F39 |
| Selection | #EEEFEA | #30352F |
| Coral | #C85A4B | #DF7D70 |
| Inset surface | #F8F8F5 | #272B27 |
| Chart track | #E8EBE4 | #444B43 |

These values come from the final gallery source. Production semantic tokens must pass contrast checks. In light mode use a darker muted text such as #646B61 for essential metadata, and test stronger coral fills or dark label text where necessary. The palette values above preserve the prototype reference. Provide system, light and dark settings.

## Type and geometry

- Use the macOS system sans stack and the equivalent native system font on web. Use tabular digits for timers, duration, rates and monetary values.
- Reference sizes are 32 px for page titles, 15 px for section headings, 12–14 px for content, and up to 70 px for the Today timer. Treat the prototype's 10–11 px microtype as reference only. Keep production controls, labels and metadata legible with text scaling.
- Use a roughly 190 px sidebar, 38–42 px page insets, 30–36 px between major groups and thin separators between records. Use 7–9 px corner radii on controls and 11–13 px on panels and popovers. Use shadows sparingly for floating surfaces.
- Desktop uses native title bar and menu bar behavior. Web uses the same app shell without simulated Mac chrome. At narrow widths, stack columns and preserve labeled, keyboard-accessible navigation. Carry row status into the compact layout.

## Patterns

- **Navigation.** Today, History and Reports stay visible. Workspace, Projects and Settings are contextual. Selected items use neutral fill and stronger weight.
- **Timer.** Active status uses text plus a small coral mark. Use a labeled primary action for Start or Stop. Pause and Resume remain accessible from the timer and menu bar. The timer updates visually without announcing every second.
- **Entry rows.** Time range and context read left to right with right-aligned duration. Use short status labels for billable, non-billable, pending and locked states.
- **Editor.** Use a detail panel where space allows and a focused full-width view on narrow screens. Associate inline errors with fields, preserve typed input during retry, and restore focus when closing.
- **Reports.** Use a baseline, restrained bars and a single coral highlight. Pair every chart with readable numeric values or an accessible table. Show currency with estimated value.
- **Status and input.** Keep keyboard focus visible. Label icon actions for VoiceOver. Announce save, timer state and sync results politely. Respect reduced motion. Reserve prominent feedback for actions requiring attention.
- **Sign-in.** Use the official Google-branded control in production. Keep the remaining sign-in surface quiet and place errors near the action.

## Shared controls

Use React Aria Components for composite control behavior in `packages/ui` and style
its primitives with Quiet Editorial semantic tokens. Keep keyboard navigation,
typeahead, focus management, touch interaction and form validation in the library.
Use native semantic elements for simple buttons and inputs; introduce further
shared wrappers as a flow needs them rather than rebuilding composite behavior.

All single-choice dropdowns use `Select` from `@minuform/ui/select`, including
filters, preferences, onboarding and entry/catalog editors. Its option children
are collection data; React Aria renders the trigger and menu. Give every control
an explicit `aria-label` or `aria-labelledby`. Use `value`/`onValueChange` for
controlled selections, `defaultValue` for form defaults, and `name` for FormData.
An empty string represents the existing “All”, “No preference”, or “Choose” option.
Required fields preserve native form validation and focus the visible trigger.

Triggers have a fine border, 8 px corners, a trailing chevron, visible keyboard
focus and an ellipsis for long selected names. Menus use 12 px corners, a restrained
shadow, neutral focus fill, a focus outline and a checkmark for the selected value.
Long lists scroll within the available viewport. Menus escape wrapping labels and
remain inside native dialogs and the themed app shell so selection, modal focus
and theme inheritance work together.

Run `npm run test:ui` for browser regression checks (`npx playwright install chromium`
for the bundled browser, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed
Chromium executable). The isolated Vite fixture exercises shared production
components without an account or database and is excluded from production routes.
