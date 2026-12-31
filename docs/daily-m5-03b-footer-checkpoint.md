# DAILY-M5-03B route layout checkpoint

| Source region | Owner | Acceptance check | Evidence |
| --- | --- | --- | --- |
| `requirements/UI/daily-workspace-quill-v12.html`: task dialog form, Quill editor, footer, and mobile rules | `src/ui/task-editor.js`, `src/ui/task-editor.css`; shared shell in `src/ui/daily.css` | `/new` and `/:id/edit` keep the source field and toolbar order, fill available height and workspace width, and keep their action row at the viewport bottom. Short mobile forms fit without surplus editor space; longer content remains scrollable. | `tests/ui-live.spec.js` M5-03B responsive route test; [520 new](../.atlas/evidence/DAILY-M5-03B-go-002/m5-03b-new-520-light.png), [520 edit](../.atlas/evidence/DAILY-M5-03B-go-002/m5-03b-edit-520-light.png), [1920 new](../.atlas/evidence/DAILY-M5-03B-go-002/m5-03b-new-1920-light.png) |
| Same task dialog details region and footer action pattern | `src/ui/task-editor.js`, `src/ui/task-editor.css` | `/:id` keeps Back to tasks, Edit, and Done visible at the viewport bottom while task details can scroll. On mobile, Created date, Modified date, and Modified by use the same block and order as `/:id/edit` below the details. Desktop retains the three-column property group. | Same responsive route test; [390 view](../.atlas/evidence/DAILY-M5-03B-go-002/m5-03b-view-390-light.png) and [520 view](../.atlas/evidence/DAILY-M5-03B-go-002/m5-03b-view-520-light.png) |

The source uses a modal editor capped at 850px. DAILY-M5-03B uses task routes, so the full route width and removal of the shared 1500px main cap on these routes, viewport-height layout, and sticky action rows are intentional route adaptations. The source file is unchanged.

The approved route study originally placed all three metadata fields above Details on mobile `/:id`. The user's later mobile detail correction reuses the application's edit metadata block instead: dates side by side below rich content, then Modified by on the next row. This revision changes presentation only.

The study originally kept the header New task button on desktop detail/edit. The user's later route correction shows that button only on the task list, at every width. `src/ui/daily.js` owns this shared header variant through its page and route state; the M5-03B responsive route test checks `/`, `/new`, `/:id`, and `/:id/edit` at 902 × 782 and other widths.
