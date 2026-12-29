import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api, ApiError, getToken } from "../lib/api";

type Evidence = {
  id: string;
  kind: string;
  label: string;
  external_url: string | null;
  original_name: string | null;
  size_bytes: number;
};

type Deliverable = {
  id: string;
  title: string;
  instructions: string;
  max_size_mb: number;
  max_score: number;
  allowed_extensions: string;
  submission_id: string | null;
  submission_status: string | null;
  score: number | null;
  reviewer_notes: string | null;
  reviewed_at: string | null;
};

type AccessStatus = "none" | "pending" | "approved" | "denied";

type CaseAccess = {
  case: { id: string; title: string; summary: string | null };
  pathStatus: string;
  accessStatus: AccessStatus;
};

type CaseDetail = {
  id: string;
  title: string;
  summary: string | null;
  body_md: string;
  status: string;
  due_at: string | null;
};

function BackToCases() {
  return (
    <Link to="/cases" className="case-detail-back">
      <span className="case-detail-back-arrow" aria-hidden>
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
      All cases
    </Link>
  );
}

export function CaseDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const isStaff = user?.role === "platform_admin";
  const isOrgAdmin = user?.role === "org_admin";
  const [caseRow, setCaseRow] = useState<CaseDetail | null>(null);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [files, setFiles] = useState<Record<string, FileList | null>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [access, setAccess] = useState<CaseAccess | null>(null);
  const [requesting, setRequesting] = useState(false);

  async function load() {
    if (!id) return;
    setLoading(true);
    try {
      const data = await api<{
        case: CaseDetail;
        evidence: Evidence[];
        deliverables: Deliverable[];
      }>(`/api/cases/${id}`);
      setCaseRow(data.case);
      setEvidence(data.evidence);
      setDeliverables(data.deliverables);
      setAccess(null);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        try {
          const info = await api<CaseAccess>(`/api/cases/${id}/access`);
          if (info.pathStatus !== "locked" && info.accessStatus !== "approved") {
            setAccess(info);
            setError(null);
            return;
          }
        } catch {
          // fall through to the original error
        }
      }
      setError(err instanceof ApiError ? err.message : "Failed to load case");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  async function downloadEvidence(evidenceId: string, label: string) {
    if (!id) return;
    const token = getToken();
    const item = evidence.find((e) => e.id === evidenceId);
    if (item?.kind === "external_link" && item.external_url) {
      window.open(item.external_url, "_blank", "noopener,noreferrer");
      return;
    }
    const res = await fetch(`/api/cases/${id}/evidence/${evidenceId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? "Download failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = label;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function submitDeliverable(e: FormEvent, deliverableId: string) {
    e.preventDefault();
    const selected = files[deliverableId];
    if (!selected?.length) {
      setError("Choose at least one file");
      return;
    }
    setSubmitting(deliverableId);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      for (let i = 0; i < selected.length; i++) {
        form.append("files", selected[i]);
      }
      await api(`/api/deliverables/${deliverableId}/submissions`, {
        method: "POST",
        body: form,
      });
      setMessage(
        "Submission uploaded — pending DFIR review. When every deliverable on this case is submitted, the next case unlocks.",
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Upload failed");
    } finally {
      setSubmitting(null);
    }
  }

  async function requestAccess() {
    if (!id) return;
    setRequesting(true);
    setError(null);
    try {
      await api(`/api/cases/${id}/access-request`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Request failed");
    } finally {
      setRequesting(false);
    }
  }

  if (loading) return <p className="muted">Opening case…</p>;
  if (access) {
    const status = access.accessStatus;
    return (
      <div className="case-detail-page">
        <header className="case-detail-hero">
          <div className="case-detail-hero-top">
            <BackToCases />
          </div>
          <div className="case-detail-hero-copy">
            <p className="portal-hero-kicker">Case access</p>
            <h1>{access.case.title}</h1>
            {access.case.summary && <p>{access.case.summary}</p>}
          </div>
        </header>
        {error && <div className="alert error">{error}</div>}
        <section className="briefing-panel case-detail-panel case-access-panel">
          {status === "pending" ? (
            <>
              <div className="case-detail-section-heading">
                <div>
                  <p className="page-kicker">Access request</p>
                  <h2>Access requested</h2>
                </div>
              </div>
              <p className="muted">
                DFIR has your request. The case opens here as soon as it is approved.
              </p>
            </>
          ) : (
            <>
              <div className="case-detail-section-heading">
                <div>
                  <p className="page-kicker">Access request</p>
                  <h2>{status === "denied" ? "Request declined" : "Request access to this case"}</h2>
                </div>
              </div>
              <p className="muted">
                {status === "denied"
                  ? "DFIR declined your last request for this case. You can ask again."
                  : "Cases open after DFIR approves your request. You'll see the brief, evidence and deliverables once approved."}
              </p>
              <button
                type="button"
                className="btn btn-accent"
                disabled={requesting}
                onClick={() => void requestAccess()}
              >
                {requesting ? "Sending…" : status === "denied" ? "Request again" : "Request access"}
              </button>
            </>
          )}
        </section>
      </div>
    );
  }
  if (error && !caseRow) {
    return (
      <div>
        <div className="alert error">{error}</div>
        <Link to="/cases" className="btn btn-ghost">Back to cases</Link>
      </div>
    );
  }
  if (!caseRow) return null;

  return (
    <div className="case-detail-page">
      <header className="case-detail-hero">
        <div className="case-detail-hero-top">
          <BackToCases />
          <span className={`status ${caseRow.status}`}>{caseRow.status}</span>
        </div>
        <div className="case-detail-hero-copy">
          <p className="portal-hero-kicker">Case workspace</p>
          <h1>{caseRow.title}</h1>
          {caseRow.summary && <p>{caseRow.summary}</p>}
        </div>
        <div className="case-detail-meta">
          <span>Protected organization workspace</span>
          {caseRow.due_at && (
            <span>
              Due{" "}
              <time dateTime={caseRow.due_at}>
                {new Date(caseRow.due_at).toLocaleDateString()}
              </time>
            </span>
          )}
        </div>
      </header>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <div
        className={`case-detail-overview ${caseRow.body_md.trim() ? "" : "case-detail-overview--solo"}`}
      >
        {caseRow.body_md.trim() && (
          <section className="briefing-panel case-detail-panel case-detail-report">
            <div className="case-detail-section-heading">
              <div>
                <p className="page-kicker">Investigation brief</p>
                <h2>Report</h2>
              </div>
            </div>
            <div className="scenario">{caseRow.body_md}</div>
          </section>
        )}

        <aside className="briefing-panel case-detail-panel case-detail-evidence">
          <div className="case-detail-section-heading">
            <div>
              <p className="page-kicker">Case material</p>
              <h2>Evidence</h2>
            </div>
            <span className="case-detail-count">{evidence.length}</span>
          </div>
          {evidence.length === 0 && <p className="muted">No evidence attached.</p>}
          <div className="evidence-list">
            {evidence.map((ev) => (
              <button
                key={ev.id}
                type="button"
                className="evidence-item"
                onClick={() => void downloadEvidence(ev.id, ev.label)}
              >
                <span className="evidence-item-icon" aria-hidden>
                  {ev.kind === "external_link" ? "↗" : "↓"}
                </span>
                <span>
                  <strong>{ev.label}</strong>
                  <small>{ev.kind === "external_link" ? "Open external link" : "Download evidence"}</small>
                </span>
              </button>
            ))}
          </div>
        </aside>
      </div>

      <section className="briefing-panel case-detail-panel case-detail-deliverables">
        <div className="case-detail-section-heading">
          <div>
            <p className="page-kicker">Required response</p>
            <h2>Deliverables</h2>
          </div>
          <span className="case-detail-count">
            {isStaff
              ? deliverables.length
              : deliverables.filter((d) => d.submission_status !== "accepted").length}
          </span>
        </div>
        {!isStaff &&
          deliverables.length > 0 &&
          deliverables.every((d) => d.submission_status === "accepted") && (
            <p className="muted">
              All deliverables for this case are reviewed.{" "}
              <Link to="/results">See your scores on My results</Link>.
            </p>
          )}
        {deliverables
          .filter((d) => isStaff || d.submission_status !== "accepted")
          .map((d) => {
          const status = d.submission_status;
          const isAccepted = status === "accepted";
          const isPending = status === "submitted" || status === "under_review";
          const needsRevision = status === "revision_requested";
          const canUpload = !isStaff && !isOrgAdmin && !isAccepted;

          return (
            <article key={d.id} className="deliverable-card">
              <div className="deliverable-card-heading">
                <h3>{d.title}</h3>
                <div className="ticket-status-pair">
                  <span className="status pts">{d.max_score} PTS</span>
                </div>
              </div>
              <p className="muted">{d.instructions}</p>
              <p className="deliverable-rules">
                Allowed: {d.allowed_extensions} · max {d.max_size_mb} MB per file · worth up to{" "}
                {d.max_score} points
              </p>
              {isOrgAdmin ? (
                <p className="muted">
                  Organization admins view cases and follow team progress on the{" "}
                  <Link to="/org">Team dashboard</Link>. Analysts upload the submissions.
                </p>
              ) : isStaff ? (
                <p className="muted">
                  Platform admins review client submissions in Admin — trainee uploads are disabled
                  on this account.
                  {isAccepted ? " (Accepted — client sees this on My results only.)" : ""}
                </p>
              ) : isPending ? (
                <p className="muted">
                  Upload received — waiting for DFIR review. Scores appear on{" "}
                  <Link to="/results">My results</Link> after scoring.
                </p>
              ) : (
                <>
                  {needsRevision && (
                    <p className="muted" style={{ marginBottom: "0.75rem" }}>
                      DFIR requested a revision. Upload a new file below. Final scores stay on{" "}
                      <Link to="/results">My results</Link>.
                    </p>
                  )}
                  {needsRevision && d.reviewer_notes && (
                    <div className="deliverable-review-note">
                      <span className="deliverable-review-note-label">
                        DFIR note
                        {d.reviewed_at ? ` · ${new Date(d.reviewed_at).toLocaleString()}` : ""}
                      </span>
                      <p>{d.reviewer_notes}</p>
                    </div>
                  )}
                  {canUpload && (
                    <form
                      onSubmit={(e) => void submitDeliverable(e, d.id)}
                      className="deliverable-upload"
                    >
                      <input
                        type="file"
                        multiple
                        aria-label={`Choose files for ${d.title}`}
                        onChange={(e) =>
                          setFiles((prev) => ({ ...prev, [d.id]: e.target.files }))
                        }
                        required
                      />
                      <button
                        className="btn btn-accent"
                        type="submit"
                        disabled={submitting === d.id}
                      >
                        {submitting === d.id
                          ? "Uploading…"
                          : needsRevision
                            ? "Upload revised submission"
                            : "Upload submission"}
                      </button>
                    </form>
                  )}
                </>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
