import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api, ApiError } from "../lib/api";

type TicketItem = {
  id: string;
  title: string;
  body: string;
  urgency: "low" | "medium" | "high" | "critical";
  status: "open" | "in_progress" | "resolved" | "closed";
  created_at: string;
  org_name?: string;
  creator_name?: string;
};

const URGENCY_OPTIONS = ["low", "medium", "high", "critical"] as const;

function capitalizeLabel(value: string) {
  if (value === "open") return "Submitted";
  return value
    .replaceAll("_", " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function TicketsPage() {
  const { user } = useAuth();
  const isSoc = user?.role === "platform_admin";
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [urgency, setUrgency] = useState<(typeof URGENCY_OPTIONS)[number]>("medium");
  const [statusFilter, setStatusFilter] = useState("");
  const [urgencyFilter, setUrgencyFilter] = useState("");

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (urgencyFilter) params.set("urgency", urgencyFilter);
      const query = params.toString();
      const data = await api<{ tickets: TicketItem[] }>(
        `/api/tickets${query ? `?${query}` : ""}`,
      );
      setTickets(data.tickets);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load tickets");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [statusFilter, urgencyFilter]);

  async function createTicket(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setMessage(null);
    setError(null);
    try {
      await api("/api/tickets", {
        method: "POST",
        body: JSON.stringify({ title, body, urgency }),
      });
      setTitle("");
      setBody("");
      setUrgency("medium");
      setMessage("Ticket submitted to the DFIR team.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create ticket");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="tickets-page">
      <header className="tickets-header">
        <div>
          <p className="page-kicker">{isSoc ? "DFIR queue" : "Support"}</p>
          <h1 className="page-title">{isSoc ? "Client tickets" : "Support tickets"}</h1>
          <p className="page-lead">
            {isSoc
              ? "Triage standalone support requests from client organizations by urgency and status."
              : "Open a standalone support request for the DFIR team. Choose urgency so critical issues are handled first."}
          </p>
        </div>
      </header>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      {!isSoc && (
        <section className="panel tickets-create">
          <h2>New ticket</h2>
          <form onSubmit={(e) => void createTicket(e)}>
            <label className="field">
              <span>Title</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Short summary of the issue"
                required
                minLength={3}
                maxLength={200}
              />
            </label>
            <label className="field">
              <span>Details</span>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Describe what you need help with"
                required
                minLength={10}
                maxLength={10_000}
              />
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
            <button className="btn btn-accent" type="submit" disabled={submitting}>
              {submitting ? "Submitting…" : "Submit ticket"}
            </button>
          </form>
        </section>
      )}

      <section className="panel tickets-list-panel">
        <div className="tickets-list-heading">
          <h2>{isSoc ? "All organizations" : "Your organization"}</h2>
          <div className="tickets-filters">
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="open">Submitted</option>
              <option value="in_progress">In progress</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select
              aria-label="Filter by urgency"
              value={urgencyFilter}
              onChange={(e) => setUrgencyFilter(e.target.value)}
            >
              <option value="">All urgencies</option>
              {URGENCY_OPTIONS.map((level) => (
                <option key={level} value={level}>
                  {capitalizeLabel(level)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && <p className="muted">Loading tickets…</p>}
        {!loading && tickets.length === 0 && <p className="muted">No tickets yet.</p>}

        <ul className="ticket-list">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <Link to={`/tickets/${ticket.id}`} className="ticket-card">
                <div className="ticket-card-main">
                  <div className="ticket-card-title-row">
                    <h3>{ticket.title}</h3>
                    <div className="ticket-status-pair">
                      <span className={`status urgency-${ticket.urgency}`}>
                        {capitalizeLabel(ticket.urgency)}
                      </span>
                      <span className={`status ticket-progress ticket-${ticket.status}`}>
                        {capitalizeLabel(ticket.status)}
                      </span>
                    </div>
                  </div>
                  <p className="muted ticket-card-preview">{ticket.body}</p>
                  <div className="ticket-card-meta muted">
                    {ticket.org_name && <span>{ticket.org_name}</span>}
                    {ticket.creator_name && <span>{ticket.creator_name}</span>}
                    <span>{new Date(ticket.created_at).toLocaleString()}</span>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
