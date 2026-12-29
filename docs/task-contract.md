# Task handoff — DAILY-M2-01

`npm run migrate` applies `001_accounts` then `002_tasks`. It adds the approved
`tasks` table and inserts no task rows. The migration is the only production
data change in this ticket. `src/task-contract.js` owns server validation;
ticket 02 must call `validateTaskDraft` before any task write. This ticket has
no task route or production task query.

## JSON shape

The browser sends `title`, `priority`, `status`, `startDate`, `dueDate`, and
`content` for a create or update draft. `title` is trimmed, nonempty, and at
most 255 Unicode code points. `priority` is `LOW`, `MEDIUM`, or `HIGH`;
`status` is `TODO` or `DONE`. Dates are real calendar strings in `YYYY-MM-DD`
form or `null` within MySQL's supported years 1000–9999; if both are present,
`dueDate >= startDate`. A new task's
`startDate` comes from the editor's local calendar; the server validates that
date without timezone reinterpretation. Invalid values throw
`TaskValidationError` with a `field`; routes translate this to a validation
response and make no partial write.

`content` has exactly `{format:'quill-delta',version:1,data:{ops:[...]}}`.
Allowed operations insert nonempty text or `{divider:true}`. Attributes may
be `bold`, `italic`, `underline`, `blockquote`, `code-block` with value `true`,
`header` with value `1` or `2`, or `list` with value `bullet`, `ordered`,
`checked`, or `unchecked`. Other embeds and attributes, including links and
images, are rejected. The final operation must end in a newline; `{ops:[{insert:'\n'}]}`
is a valid blank document. Maximums: 2,000 operations, 30,000 text code
points, and 64 KiB for `JSON.stringify(content)` in UTF-8. Delta remains
structured JSON; consumers must not treat exported HTML as trusted content.
Ticket 02 must set a finite HTTP JSON body limit that permits the 64 KiB
content ceiling plus envelope overhead.

The server derives `accountId` and `modifiedByAccountId` from the authenticated
session; neither is accepted in a draft. It creates decimal string `id` values
and UTC ISO timestamps `createdAt`, `updatedAt`, and nullable `completedAt`.
`TODO` requires `completedAt = null`; `DONE` requires a server timestamp.
Ticket 02 owns transitions and persistence of that invariant. `modifiedBy`
is display profile data joined from the account named by
`modified_by_account_id`, scoped to the task owner. Client-provided IDs and
timestamps are rejected by the draft validator.

Ticket 02 queries only the session owner's records: list by `account_id`,
ordered `updated_at DESC, id DESC`; single read/write/status/delete by task
`id` and `account_id`; display join from the task's
`modified_by_account_id` to `accounts.id`. The initial account has zero tasks,
and its first successful POST will create the first row. Search, calendar
filter, and alternate sort belong to M3. Delete All belongs to M4.
