import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api, ApiError } from "../lib/api";

type TicketDetail = {
  id: string;
  organization_id: string;
  created_by: string;
  title: string;
  body: string;
  urgency: "low" | "medium" | "high" | "critical";
  status: "open" | "in_progress" | "resolved" | "closed";
  soc_notes: string | null;
  assigned_to: string | null;
  created_at: string;
  updated_at: string;
  org_name?: string;
  creator_name?: string;
  assignee_name?: string | null;
};

const URGENCY_OPTIONS = ["low", "medium", "high", "critical"] as const;
const STATUS_OPTIONS = ["open", "in_progress", "resolved", "closed"] as const;

function capitalizeLabel(value: string) {
  if (value === "open") return "Submitted";
  return value
    .replaceAll("_", " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function TicketDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const isSoc = user?.role === "platform_admin";
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [urgency, setUrgency] = useState<(typeof URGENCY_OPTIONS)[number]>("medium");
  const [status, setStatus] = useState<(typeof STATUS_OPTIONS)[number]>("open");
  const [socNotes, setSocNotes] = useState("");

  async function load() {
    if (!id) return;
    setLoading(true);
    try {
      const data = await api<{ ticket: TicketDetail }>(`/api/tickets/${id}`);
      setTicket(data.ticket);
      setTitle(data.ticket.title);
      setBody(data.ticket.body);
      setUrgency(data.ticket.urgency);
      setStatus(data.ticket.status);
      setSocNotes(data.ticket.soc_notes ?? "");
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load ticket");
      setTicket(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  async function saveClient(e: FormEvent) {
    e.preventDefault();
    if (!id) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const data = await api<{ ticket: TicketDetail }>(`/api/tickets/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ title, body, urgency }),
      });
      setTicket(data.ticket);
      setMessage("Ticket updated.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed");
    } finally {
      setSaving(false);
    }
  }

  async function saveSoc(e: FormEvent) {
    e.preventDefault();
    if (!id || !user) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const data = await api<{ ticket: TicketDetail }>(`/api/tickets/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          urgency,
          socNotes: socNotes.trim() ? socNotes : null,
          assignedTo: user.id,
        }),
      });
      setTicket(data.ticket);
      setMessage("Ticket triage saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="muted">Opening ticket…</p>;
  if (error && !ticket) {
    return (
      <div>
        <div className="alert error">{error}</div>
        <Link to="/tickets" className="btn btn-ghost">
          Back to tickets
        </Link>
      </div>
    );
  }
  if (!ticket) return null;

  const canClientEdit =
    !isSoc && ticket.created_by === user?.id && ticket.status === "open";

  return (
    <div className="ticket-detail-page">
      <div className="ticket-detail-top">
        <Link to="/tickets" className="ticket-back-link">
          <span className="ticket-back-arrow" aria-hidden>
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none">
              <path
                d="M12.5 4.5 7 10l5.5 5.5"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="square"
                strokeLinejoin="miter"
              />
            </svg>
          </span>
          Tickets
        </Link>
      </div>

      <p className="page-kicker">Support ticket</p>
      <div className="ticket-card-title-row ticket-detail-title-row">
        <h1 className="page-title">{ticket.title}</h1>
        <div className="ticket-status-pair">
          <span className={`status urgency-${ticket.urgency}`}>
            {capitalizeLabel(ticket.urgency)}
          </span>
          <span className={`status ticket-progress ticket-${ticket.status}`}>
            {capitalizeLabel(ticket.status)}
          </span>
        </div>
      </div>
      <p className="page-lead">
        {[ticket.org_name, ticket.creator_name, new Date(ticket.created_at).toLocaleString()]
          .filter(Boolean)
          .join(" · ")}
      </p>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="panel">
        <h2>Request</h2>
        <div className="scenario">{ticket.body}</div>
        {ticket.soc_notes && (
          <div className="ticket-soc-notes">
            <h3>DFIR notes</h3>
            <p>{ticket.soc_notes}</p>
            {ticket.assignee_name && (
              <p className="muted">Assigned to {ticket.assignee_name}</p>
            )}
          </div>
        )}
      </section>

      {canClientEdit && (
        <section className="panel">
          <h2>Edit submitted ticket</h2>
          <form onSubmit={(e) => void saveClient(e)}>
            <label className="field">
              <span>Title</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required />
            </label>
            <label className="field">
              <span>Details</span>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} required />
            </label>
            <label className="field">
              <span>Urgency</span>
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as (typeof URGENCY_OPTIONS)[number])}
              >
                {URGENCY_OPTIONS.map((level) => (
                  <option key={level} value={level}>
                    {capitalizeLabel(level)}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn btn-accent" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </form>
        </section>
      )}

      {isSoc && (
        <section className="panel">
          <h2>DFIR triage</h2>
          <form onSubmit={(e) => void saveSoc(e)}>
            <label className="field">
              <span>Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as (typeof STATUS_OPTIONS)[number])}
              >
                {STATUS_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {capitalizeLabel(value)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Urgency</span>
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as (typeof URGENCY_OPTIONS)[number])}
              >
                {URGENCY_OPTIONS.map((level) => (
                  <option key={level} value={level}>
                    {capitalizeLabel(level)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>DFIR notes</span>
              <textarea
                value={socNotes}
                onChange={(e) => setSocNotes(e.target.value)}
                placeholder="Internal response / next steps for the client"
              />
            </label>
            <button className="btn btn-accent" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save triage"}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
