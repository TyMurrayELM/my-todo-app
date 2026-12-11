// The MCP server: the tools Claude sees, with their descriptions and
// input shapes. The work itself is in tools.ts.

import { McpServer } from 'npm:@modelcontextprotocol/server@2.5.0';
import { z } from 'npm:zod@4.6.7';
import { whichAccount } from './auth.ts';
import {
  MAX_BULK_MOVE,
  MAX_NOTES_LENGTH,
  MAX_REPEAT_LENGTH,
  MAX_TASK_LENGTH,
  ToolError,
  type ToolContext,
  addSubtask,
  addTodo,
  changeDate,
  completeTodo,
  createCalendarInvite,
  editTodo,
  listRepeating,
  listTodos,
  moveTodos,
  setRepeat,
  stopRepeat,
} from './tools.ts';

const id = (what: string) =>
  z
    .string()
    .min(36)
    .max(60)
    .describe(
      `${what}, exactly as list_todos returned it. One day of a repeating to-do ends in _YYYY-MM-DD.`
    );

const day = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Write the date as YYYY-MM-DD')
    .describe(`${what}, written as YYYY-MM-DD`);

const repeat = (what: string) =>
  z
    .string()
    .min(1)
    .max(MAX_REPEAT_LENGTH)
    .describe(
      `${what}. One of: daily, every-other-day, weekdays (Monday to Friday), weekly, bi-weekly (every 2 weeks), monthly (same day each month), first-of-month; or every:N:days, every:N:weeks, every:N:months, every:N:years (like every:3:days or every:1:years); or days: with day codes SU, MO, TU, WE, TH, FR, SA (like days:MO,WE,FR)`
    );

export const buildServer = (ctx: ToolContext): McpServer => {
  const server = new McpServer(
    { name: 'tabs-day-todos', version: '1.2.0' },
    {
      instructions:
        "Manages the owner's to-dos in tabs.day. Call list_todos first to get ids; its `today` field is today's date where the owner lives. Each call changes one to-do, except move_todos, which moves several to one day. A repeating to-do has one id for the whole series and, for each day, that id followed by _YYYY-MM-DD; list_repeating shows every series with its schedule. edit_todo renames a to-do or sub-item and edits its note. No to-do can be deleted here." +
        whichAccount(ctx.account, ctx.list),
    }
  );

  // Runs a tool and turns its answer, or its problem, into an MCP result
  const run =
    (tool: (ctx: ToolContext, args: unknown) => Promise<unknown>) => async (args: unknown) => {
      try {
        const result = await tool(ctx, args);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        if (error instanceof ToolError) {
          return { isError: true, content: [{ type: 'text' as const, text: error.message }] };
        }
        console.error('todo-mcp: tool failed', error);
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: 'Something went wrong on the server. Call list_todos to see the current state before trying again.',
            },
          ],
        };
      }
    };

  server.registerTool(
    'list_todos',
    {
      title: 'List open to-dos',
      description:
        'Find open (not completed) to-dos. Optional: a search term (matches the title, notes and sub-item titles) and a date range. With dates, returns the to-dos due in that range, including the days of repeating to-dos. With only `from`, the range is that day and the six after it; with only `to`, it starts today. Without dates, returns every open one-time to-do, the Task Bank (to-dos with no due date) and repeating to-dos for the next 7 days. Each to-do has id, title, due_date, status and sub_items. `account` is the tabs.day account this connection is signed in to.',
      inputSchema: z.object({
        search: z.string().max(100).optional().describe('Words to look for'),
        from: day('First day of the range').optional(),
        to: day('Last day of the range').optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(300)
          .optional()
          .describe('Most to-dos to return (default 100)'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(listTodos)
  );

  server.registerTool(
    'add_todo',
    {
      title: 'Add a to-do',
      description:
        'Create one to-do. With due_date it goes on that day; without one it goes to the Task Bank, the list of to-dos with no day. With repeat it becomes a repeating to-do that starts on due_date, which is then required. weekly, bi-weekly, monthly and every:N:... repeat counted from due_date, so make due_date the first day it should happen.',
      inputSchema: z.object({
        title: z.string().min(1).max(MAX_TASK_LENGTH).describe('What needs doing'),
        notes: z.string().max(MAX_NOTES_LENGTH).optional().describe('Longer notes'),
        due_date: day('The day it is due, or the first day of a repeating to-do').optional(),
        repeat: repeat('How it repeats, for a repeating to-do').optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    run(addTodo)
  );

  server.registerTool(
    'complete_todo',
    {
      title: 'Complete a to-do or sub-item',
      description:
        'Mark one to-do, or one sub-item, complete. For a repeating to-do this completes only the day in the id; the other days stay open.',
      inputSchema: z.object({ id: id('Id of the to-do or sub-item') }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run(completeTodo)
  );

  server.registerTool(
    'add_subtask',
    {
      title: 'Add a sub-item',
      description: 'Add one sub-item under an existing to-do.',
      inputSchema: z.object({
        todo_id: id('Id of the to-do it goes under'),
        title: z.string().min(1).max(MAX_TASK_LENGTH).describe('The sub-item'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    run(addSubtask)
  );

  server.registerTool(
    'edit_todo',
    {
      title: 'Rename a to-do or sub-item, or edit its note',
      description:
        'Change the name and/or the note of one to-do or one sub-item. `title` is the new name. For the note use one of: `add_to_notes`, which adds text on a new line after what is already there (use this when the owner says "add a note"), or `notes`, which replaces the whole note (an empty string clears it). list_todos shows the current note. For a repeating to-do, or a sub-item of one, the change shows on every day it comes up. The answer gives previous_title and previous_notes, so a wrong edit can be put back. A birthday to-do from the People screen cannot be renamed here; its note can be edited.',
      inputSchema: z.object({
        id: id('Id of the to-do or sub-item'),
        title: z.string().min(1).max(MAX_TASK_LENGTH).optional().describe('The new name'),
        notes: z
          .string()
          .max(MAX_NOTES_LENGTH)
          .optional()
          .describe(
            'The whole new note, replacing what was there. An empty string clears the note'
          ),
        add_to_notes: z
          .string()
          .min(1)
          .max(MAX_NOTES_LENGTH)
          .optional()
          .describe('Text to add on a new line at the end of the note. Not together with notes'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run(editTodo)
  );

  server.registerTool(
    'change_date',
    {
      title: 'Move a to-do to another day',
      description:
        'Move one to-do to a different due date. Also gives a Task Bank to-do a date. For a repeating to-do only the day in the id moves: it becomes a one-time to-do with a new id and the series carries on.',
      inputSchema: z.object({
        id: id('Id of the to-do'),
        due_date: day('The new due date'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run(changeDate)
  );

  server.registerTool(
    'move_todos',
    {
      title: 'Move several to-dos to one day',
      description: `Move up to ${MAX_BULK_MOVE} to-dos to the same due date in one call, for example everything left over from yesterday to today. Each one moves the way change_date moves it. They are handled one by one: the answer lists the ones that moved and, under not_moved, the ones that did not with the reason. To move to-dos to different days, call this once per day.`,
      inputSchema: z.object({
        ids: z.array(id('Id of a to-do')).min(1).max(MAX_BULK_MOVE).describe('The to-dos to move'),
        due_date: day('The new due date for all of them'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run(moveTodos)
  );

  server.registerTool(
    'list_repeating',
    {
      title: 'List repeating to-dos',
      description:
        'List every repeating to-do with its schedule: id, title, repeats (as stored), repeats_text (in words), starts, and next_date with next_id, the next day that is not yet done. Use this to find a repeating to-do whose next day is far off, since list_todos only shows the days inside its date range. Optional search term (matches the title and notes).',
      inputSchema: z.object({
        search: z.string().max(100).optional().describe('Words to look for'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(300)
          .optional()
          .describe('Most to-dos to return (default 100)'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(listRepeating)
  );

  server.registerTool(
    'set_repeat',
    {
      title: 'Make a to-do repeat, or change its schedule',
      description:
        "Works like the app's Repeat menu. For a one-time to-do: it starts repeating from its due date. For a repeating to-do: give the id of one of its days (ending in _YYYY-MM-DD, such as next_id from list_repeating); the schedule changes for the whole series and now starts on that day, so earlier days no longer show. weekly, bi-weekly, monthly and every:N:... are counted from the start day. Not for Task Bank to-dos (give them a date first) or sub-items. To end a repeat use stop_repeat.",
      inputSchema: z.object({
        id: id('Id of the to-do'),
        repeat: repeat('The new schedule'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run(setRepeat)
  );

  server.registerTool(
    'stop_repeat',
    {
      title: 'Stop a to-do repeating',
      description:
        'End a repeating to-do. Give the id of the one day to keep (ending in _YYYY-MM-DD, such as next_id from list_repeating): the to-do becomes a one-time to-do on that day, open, or completed if that day was already done, and every other day of the series stops showing, past days included. Nothing is deleted, and set_repeat on the same to-do brings the series back. If the owner wants nothing left to do, complete the remaining one-time to-do afterwards with complete_todo. This ends the whole series, so confirm with the owner which to-do they mean before calling it.',
      inputSchema: z.object({ id: id('Id of the day to keep') }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    run(stopRepeat)
  );

  server.registerTool(
    'create_calendar_invite',
    {
      title: 'Make a Google Calendar invite link',
      description:
        "Build a Google Calendar invite for one to-do: its title, notes, link and sub-items, at the given time, with the given guests. This works like the app's calendar button: it returns event_link, and the event is created (and guests emailed) only when the owner opens that link and presses Save in Google Calendar. Always give the owner the link. A repeating to-do makes a repeating event.",
      inputSchema: z.object({
        todo_id: id('Id of the to-do'),
        start: z
          .string()
          .max(40)
          .describe(
            "Start, as YYYY-MM-DDTHH:MM in the owner's time zone (2026-12-15T14:00) or with an offset (2026-12-15T14:00:00-07:00)"
          ),
        end: z.string().max(40).describe('End, written the same way as start'),
        guests: z
          .array(z.string().max(254))
          .max(20)
          .optional()
          .describe('Email addresses to invite'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(createCalendarInvite)
  );

  return server;
};
