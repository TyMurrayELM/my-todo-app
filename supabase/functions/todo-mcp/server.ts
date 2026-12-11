// The MCP server: the tools Claude sees, with their descriptions and
// input shapes. The work itself is in tools.ts.

import { McpServer } from 'npm:@modelcontextprotocol/server@2.5.0';
import { z } from 'npm:zod@4.6.7';
import {
  MAX_BULK_MOVE,
  MAX_NOTES_LENGTH,
  MAX_TASK_LENGTH,
  ToolError,
  type ToolContext,
  addSubtask,
  addTodo,
  changeDate,
  completeTodo,
  createCalendarInvite,
  listTodos,
  moveTodos,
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

export const buildServer = (ctx: ToolContext): McpServer => {
  const server = new McpServer(
    { name: 'tabs-day-todos', version: '1.0.0' },
    {
      instructions:
        "Manages the owner's to-dos in tabs.day. Call list_todos first to get ids; its `today` field is today's date where the owner lives. Each call changes one to-do, except move_todos, which moves several to one day. Nothing can be deleted here.",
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
        'Find open (not completed) to-dos. Optional: a search term (matches the title, notes and sub-item titles) and a date range. With dates, returns the to-dos due in that range, including the days of repeating to-dos. With only `from`, the range is that day and the six after it; with only `to`, it starts today. Without dates, returns every open one-time to-do, the Task Bank (to-dos with no due date) and repeating to-dos for the next 7 days. Each to-do has id, title, due_date, status and sub_items.',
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
        'Create one to-do. With due_date it goes on that day; without one it goes to the Task Bank, the list of to-dos with no day.',
      inputSchema: z.object({
        title: z.string().min(1).max(MAX_TASK_LENGTH).describe('What needs doing'),
        notes: z.string().max(MAX_NOTES_LENGTH).optional().describe('Longer notes'),
        due_date: day('The day it is due').optional(),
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
