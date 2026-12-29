import { Router } from "express";
import { z } from "zod";
import { query } from "../db/pool.js";
import { recordAuditEvent } from "../lib/audit.js";
import { isPlatformAdmin, type Role } from "../lib/auth.js";
import { type AuthedRequest, requireAuth } from "../middleware/auth.js";
import { requireUuidParam } from "../middleware/validate.js";

export const ticketsRouter = Router();

ticketsRouter.use(requireAuth);

const urgencySchema = z.enum(["low", "medium", "high", "critical"]);
const statusSchema = z.enum(["open", "in_progress", "resolved", "closed"]);

type TicketRow = {
  id: string;
  organization_id: string;
  created_by: string;
  title: string;
  body: string;
  urgency: string;
  status: string;
  soc_notes: string | null;
  assigned_to: string | null;
  created_at: string;
  updated_at: string;
  org_name?: string;
  creator_name?: string;
  assignee_name?: string | null;
};

async function getTicketForUser(ticketId: string, user: NonNullable<AuthedRequest["user"]>) {
  const result = await query<TicketRow>(
    `SELECT t.id, t.organization_id, t.created_by, t.title, t.body, t.urgency, t.status,
            t.soc_notes, t.assigned_to, t.created_at, t.updated_at,
            o.name AS org_name, u.display_name AS creator_name,
            a.display_name AS assignee_name
     FROM tickets t
     JOIN organizations o ON o.id = t.organization_id
     JOIN users u ON u.id = t.created_by
     LEFT JOIN users a ON a.id = t.assigned_to
     WHERE t.id = $1`,
    [ticketId],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (!isPlatformAdmin(user.role) && row.organization_id !== user.organizationId) {
    return null;
  }
  return row;
}

ticketsRouter.get("/", async (req: AuthedRequest, res) => {
  const user = req.user!;
  const filters = z
    .object({
      status: statusSchema.optional(),
      urgency: urgencySchema.optional(),
    })
    .safeParse(req.query);

  if (!filters.success) {
    return res.status(400).json({ error: "Invalid ticket filters" });
  }

  const orgFilter = isPlatformAdmin(user.role) ? null : user.organizationId;
  const { status, urgency } = filters.data;

  const result = await query<TicketRow>(
    `SELECT t.id, t.organization_id, t.created_by, t.title, t.body, t.urgency, t.status,
            t.soc_notes, t.assigned_to, t.created_at, t.updated_at,
            o.name AS org_name, u.display_name AS creator_name,
            a.display_name AS assignee_name
     FROM tickets t
     JOIN organizations o ON o.id = t.organization_id
     JOIN users u ON u.id = t.created_by
     LEFT JOIN users a ON a.id = t.assigned_to
     WHERE ($1::uuid IS NULL OR t.organization_id = $1)
       AND ($2::text IS NULL OR t.status = $2)
       AND ($3::text IS NULL OR t.urgency = $3)
     ORDER BY
       CASE t.urgency
         WHEN 'critical' THEN 0
         WHEN 'high' THEN 1
         WHEN 'medium' THEN 2
         ELSE 3
       END,
       t.created_at DESC`,
    [orgFilter, status ?? null, urgency ?? null],
  );

  return res.json({ tickets: result.rows });
});

ticketsRouter.post("/", async (req: AuthedRequest, res) => {
  const user = req.user!;

  if (isPlatformAdmin(user.role)) {
    return res.status(403).json({
      error: "Platform admins triage tickets; client users create them",
    });
  }

  const parsed = z
    .object({
      title: z.string().trim().min(3).max(200),
      body: z.string().trim().min(10).max(10_000),
      urgency: urgencySchema,
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid ticket payload" });
  }

  const created = await query<TicketRow>(
    `INSERT INTO tickets (organization_id, created_by, title, body, urgency)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, organization_id, created_by, title, body, urgency, status,
               soc_notes, assigned_to, created_at, updated_at`,
    [user.organizationId, user.id, parsed.data.title, parsed.data.body, parsed.data.urgency],
  );

  const ticket = created.rows[0];
  await recordAuditEvent({
    req,
    action: "ticket.create",
    result: "success",
    organizationId: user.organizationId,
    resourceType: "ticket",
    resourceId: ticket.id,
    details: { urgency: ticket.urgency },
  });

  return res.status(201).json({ ticket });
});

ticketsRouter.get("/:id", requireUuidParam("id"), async (req: AuthedRequest, res) => {
  const ticketId = String(req.params.id);
  const ticket = await getTicketForUser(ticketId, req.user!);
  if (!ticket) {
    await recordAuditEvent({
      req,
      action: "ticket.view",
      result: "denied",
      resourceType: "ticket",
      resourceId: ticketId,
      details: { reason: "ticket_not_accessible" },
    });
    return res.status(404).json({ error: "Ticket not found" });
  }
  return res.json({ ticket });
});

ticketsRouter.patch("/:id", requireUuidParam("id"), async (req: AuthedRequest, res) => {
  const user = req.user!;
  const ticketId = String(req.params.id);
  const existing = await getTicketForUser(ticketId, user);
  if (!existing) {
    await recordAuditEvent({
      req,
      action: "ticket.update",
      result: "denied",
      resourceType: "ticket",
      resourceId: ticketId,
      details: { reason: "ticket_not_accessible" },
    });
    return res.status(404).json({ error: "Ticket not found" });
  }

  if (isPlatformAdmin(user.role)) {
    const parsed = z
      .object({
        status: statusSchema.optional(),
        socNotes: z.string().trim().max(10_000).nullable().optional(),
        assignedTo: z.string().uuid().nullable().optional(),
        urgency: urgencySchema.optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid ticket update" });
    }

    if (
      parsed.data.status === undefined &&
      parsed.data.socNotes === undefined &&
      parsed.data.assignedTo === undefined &&
      parsed.data.urgency === undefined
    ) {
      return res.status(400).json({ error: "No ticket fields to update" });
    }

    if (parsed.data.assignedTo) {
      const assignee = await query<{ id: string; role: string }>(
        `SELECT id, role FROM users WHERE id = $1`,
        [parsed.data.assignedTo],
      );
      if (!assignee.rows[0] || !isPlatformAdmin(assignee.rows[0].role as Role)) {
        return res.status(400).json({ error: "Assignee must be a platform admin" });
      }
    }

    const updated = await query<TicketRow>(
      `UPDATE tickets SET
         status = COALESCE($2, status),
         soc_notes = CASE WHEN $3::boolean THEN $4 ELSE soc_notes END,
         assigned_to = CASE WHEN $5::boolean THEN $6::uuid ELSE assigned_to END,
         urgency = COALESCE($7, urgency),
         updated_at = NOW()
       WHERE id = $1
       RETURNING id, organization_id, created_by, title, body, urgency, status,
                 soc_notes, assigned_to, created_at, updated_at`,
      [
        ticketId,
        parsed.data.status ?? null,
        parsed.data.socNotes !== undefined,
        parsed.data.socNotes ?? null,
        parsed.data.assignedTo !== undefined,
        parsed.data.assignedTo ?? null,
        parsed.data.urgency ?? null,
      ],
    );

    await recordAuditEvent({
      req,
      action: "ticket.update",
      result: "success",
      organizationId: existing.organization_id,
      resourceType: "ticket",
      resourceId: ticketId,
      details: { by: "platform_admin", fields: Object.keys(parsed.data) },
    });

    return res.json({ ticket: updated.rows[0] });
  }

  if (existing.created_by !== user.id) {
    await recordAuditEvent({
      req,
      action: "ticket.update",
      result: "denied",
      organizationId: existing.organization_id,
      resourceType: "ticket",
      resourceId: ticketId,
      details: { reason: "not_ticket_owner" },
    });
    return res.status(403).json({ error: "Only the ticket owner can edit this ticket" });
  }

  if (existing.status !== "open") {
    return res.status(400).json({ error: "Only open tickets can be edited by clients" });
  }

  const parsed = z
    .object({
      title: z.string().trim().min(3).max(200).optional(),
      body: z.string().trim().min(10).max(10_000).optional(),
      urgency: urgencySchema.optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid ticket update" });
  }

  if (
    parsed.data.title === undefined &&
    parsed.data.body === undefined &&
    parsed.data.urgency === undefined
  ) {
    return res.status(400).json({ error: "No ticket fields to update" });
  }

  const updated = await query<TicketRow>(
    `UPDATE tickets SET
       title = COALESCE($2, title),
       body = COALESCE($3, body),
       urgency = COALESCE($4, urgency),
       updated_at = NOW()
     WHERE id = $1
     RETURNING id, organization_id, created_by, title, body, urgency, status,
               soc_notes, assigned_to, created_at, updated_at`,
    [
      ticketId,
      parsed.data.title ?? null,
      parsed.data.body ?? null,
      parsed.data.urgency ?? null,
    ],
  );

  await recordAuditEvent({
    req,
    action: "ticket.update",
    result: "success",
    organizationId: existing.organization_id,
    resourceType: "ticket",
    resourceId: ticketId,
    details: { by: "client", fields: Object.keys(parsed.data) },
  });

  return res.json({ ticket: updated.rows[0] });
});
