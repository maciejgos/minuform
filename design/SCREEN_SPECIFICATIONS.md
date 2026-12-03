# Screen specifications

The product uses three primary destinations and contextual views. The mockup gallery illustrates the complete journey with sample data. First-project onboarding is the proposed tenth scene in the reconstructed gallery.

| Screen | Layout and content | Actions and states |
| --- | --- | --- |
| Sign in | Split welcome and action panes on wide layouts. Stack at narrow widths. | Sign in with Google, then route to first-project setup or Today. Show pending, canceled and retry states. |
| First project | One short form with project name and optional client, currency and rate. | Create the project and continue to Today. Validate the rate and retain inputs after failures. |
| Today | Date, page title and Add entry. Prominent timer above chronological entries, with tracked, billable and estimated value alongside. | Start from a project or recent project, optionally select a task and add a note. Pause, resume, stop, switch and edit. Provide first-day, idle, paused, running and offline states. |
| Menu bar | Native status item and compact popover with elapsed time, project and current state. | Start, pause, resume, stop, switch recent project, add entry and open Minuform. Honor the elapsed time visibility setting. Use the same state as Today. |
| History | Search and filters above entries grouped by local date. Show project context, interval, duration and billable state. | Add, edit or delete an entry. Show no results, pending sync, conflicts and finalized states. Preserve filters and selection while editing. |
| Entry editor | Side panel with project, optional task, description, start, end and billable fields. Display duration and estimated value before saving. | Save, cancel and delete where available. Validate project/task relationship and overlap. Handle ambiguous local times and field errors. Show local acceptance and pending sync separately. |
| Reports | Date range and optional client/project filters. Tracked time, billable time and estimated value precede daily/weekly trend and project breakdown. | Change range, inspect grouped totals and export the filtered CSV. Show currency groups, unrated entries, empty periods and export failures. |
| Projects | Simple list with client, project, rate and archive status. Clients and optional task management are contextual. | Create, edit, search and archive. Support standalone projects and archived history. Clearly identify effective rates and defaults. |
| Settings | Group appearance, reporting defaults, time zone, menu bar preferences and account. | Choose system/light/dark, update preferences, export data, manage sessions, sign out and delete account. Protect pending work and confirm destructive changes. |
| Timesheet Reviewer · later | Quiet review pane with dated, individually selectable suggestions and affected entries. | Preview, approve or dismiss proposals. Show errors, no suggestions and stale proposal states. Apply writes only after review and service validation. |

Use the [shared mark and wordmark](DESIGN_SYSTEM.md#brand-identity) on the welcome screen, app sidebar and popover header. Use the monochrome rendition of the same mark in the macOS menu bar.

## Flows

- **First use.** Google sign-in → personal workspace → first project → Today → start a timer.
- **Daily tracking.** Start in Today or the menu bar → pause/resume as needed → stop → verify the completed row in Today and History.
- **Missed work.** Add entry from Today, History or menu bar → choose project → enter time and optional details → save.
- **Month close.** Filter Reports by month and client → review totals and unrated rows → download matching CSV.
- **Offline recovery.** Continue locally on macOS → reconnect → see sync progress → review conflicts if required. Conflicted entries remain visible for review.

On web and narrow desktop windows, stack the Today summary and report columns and retain access to labels, filters and all essential actions. Verify the shared flows with keyboard and VoiceOver. Use inline errors and preserve entered data when a save or sync fails.
