import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, getToken } from "../lib/api";

type Org = { id: string; name: string; slug: string };

type ReviewCase = {
  id: string;
  title: string;
  slug: string;
  sortOrder: number;
  traineeCount: number;
  deliverableCount: number;
  acceptedPairs: number;
  pendingCount: number;
  expectedPairs: number;
};

type SubmissionFile = {
  id: string;
  originalName: string;
  sizeBytes: number;
  mimeType: string | null;
};

type ReviewSubmission = {
  id: string;
  status: string;
  score: number | null;
  max_score: number;
  analyst_name: string;
  analyst_email: string;
  deliverable_title: string;
  case_title: string;
  case_id: string;
  organization_id: string;
  org_name: string;
  org_slug: string;
  submitted_at: string | null;
  reviewer_notes: string | null;
  files: SubmissionFile[];
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const PENDING = new Set(["submitted", "under_review"]);

export function AdminReviewsPage() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgSlug, setOrgSlug] = useState("acme");
  const [reviewCases, setReviewCases] = useState<ReviewCase[]>([]);
  const [caseId, setCaseId] = useState<string>("");
  const [submissions, setSubmissions] = useState<ReviewSubmission[]>([]);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadCasesForOrg = useCallback(async (slug: string, preferCaseId?: string) => {
    const [orgData, casesData] = await Promise.all([
      api<{ organizations: Org[] }>("/api/admin/organizations"),
      api<{ cases: ReviewCase[] }>(
        `/api/admin/review-cases?orgSlug=${encodeURIComponent(slug)}`,
      ),
    ]);
    const clients = orgData.organizations.filter((o) => o.slug !== "platform");
    setOrgs(clients);

    let activeSlug = slug;
    if (clients.length && !clients.some((o) => o.slug === slug)) {
      activeSlug = clients.find((o) => o.slug === "acme")?.slug ?? clients[0].slug;
      setOrgSlug(activeSlug);
      const again = await api<{ cases: ReviewCase[] }>(
        `/api/admin/review-cases?orgSlug=${encodeURIComponent(activeSlug)}`,
      );
      setReviewCases(again.cases);
      const next =
        again.cases.find((c) => c.id === preferCaseId)?.id ?? again.cases[0]?.id ?? "";
      setCaseId(next);
      return next;
    }

    setReviewCases(casesData.cases);
    const next =
      casesData.cases.find((c) => c.id === preferCaseId)?.id ?? casesData.cases[0]?.id ?? "";
    setCaseId(next);
    return next;
  }, []);

  const loadSubmissions = useCallback(async (slug: string, selectedCaseId: string) => {
    if (!selectedCaseId) {
      setSubmissions([]);
      return;
    }
    const subData = await api<{ submissions: ReviewSubmission[] }>(
      `/api/admin/submissions?orgSlug=${encodeURIComponent(slug)}&caseId=${encodeURIComponent(selectedCaseId)}`,
    );
    setSubmissions(subData.submissions);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadCasesForOrg(orgSlug)
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Failed to load");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgSlug, loadCasesForOrg]);

  useEffect(() => {
    if (!caseId) {
      setSubmissions([]);
      return;
    }
    let cancelled = false;
    loadSubmissions(orgSlug, caseId).catch((err) => {
      if (!cancelled) {
        setError(err instanceof ApiError ? err.message : "Failed to load submissions");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [caseId, orgSlug, loadSubmissions]);

  const pending = useMemo(
    () => submissions.filter((s) => PENDING.has(s.status)),
    [submissions],
  );
  const scored = useMemo(
    () => submissions.filter((s) => s.status === "accepted" || s.status === "revision_requested"),
    [submissions],
  );
  const selectedCase = reviewCases.find((c) => c.id === caseId);
  const selectedOrg = orgs.find((o) => o.slug === orgSlug);

  async function downloadFile(submissionId: string, file: SubmissionFile) {
    setError(null);
    // Open the tab before the request so the click still counts as a user gesture.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const token = getToken();
    const res = await fetch(
      `/api/admin/submissions/${submissionId}/files/${file.id}/download`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!res.ok) {
      tab?.close();
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      const reason = body?.error ?? `Could not open ${file.originalName} (error ${res.status})`;
      // Show it beside the file as well: the banner at the top is easy to miss after the tab flashes.
      setFileErrors((prev) => ({ ...prev, [file.id]: reason }));
      setError(`${file.originalName}: ${reason}`);
      return;
    }
    setFileErrors((prev) => {
      if (!(file.id in prev)) return prev;
      const next = { ...prev };
      delete next[file.id];
      return next;
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    // No SVG: a blob tab shares our origin, and an SVG from a client could run script there.
    const viewable = /^(application\/pdf|image\/(?!svg)|text\/plain|video\/|audio\/)/.test(blob.type);
    if (tab && viewable) {
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return;
    }
    // Archives, disk images and the like cannot be shown in a tab, so save them instead.
    tab?.close();
    const a = document.createElement("a");
    a.href = url;
    a.download = file.originalName;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function submitReview(
    row: ReviewSubmission,
    status: "accepted" | "revision_requested",
  ) {
    setError(null);
    setMessage(null);
    setBusyId(row.id);

    let score: number | undefined;
    if (status === "accepted") {
      const raw = scores[row.id] ?? String(row.max_score);
      score = Number(raw);
      if (!Number.isInteger(score) || score < 0 || score > row.max_score) {
        setError(`Enter a whole number score between 0 and ${row.max_score}.`);
        setBusyId(null);
        return;
      }
    }

    const defaultNote =
      status === "accepted" ? "Accepted for training credit" : "Please revise and resubmit";
    const reviewerNotes = (notes[row.id] ?? "").trim() || defaultNote;

    try {
      const data = await api<{ submission: { id: string }; newAwards?: string[] }>(
        `/api/admin/submissions/${row.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status, score, reviewerNotes }),
        },
      );
      if (status === "accepted") {
        const extras =
          data.newAwards && data.newAwards.length > 0
            ? ` · awards: ${data.newAwards.join(", ")}`
            : "";
        setMessage(`Scored ${row.analyst_name} · ${score} pts${extras}`);
      } else {
        setMessage(`Revision requested for ${row.analyst_name}.`);
      }
      const nextCaseId = await loadCasesForOrg(orgSlug, caseId);
      await loadSubmissions(orgSlug, nextCaseId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Review failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="admin-reviews">
      <p className="page-kicker">Platform admin</p>
      <h1 className="page-title">Submission reviews</h1>
      <p className="page-lead muted">
        Filter by organization and case. New published cases appear here automatically; a case
        drops off when every trainee in the org has every deliverable accepted.
      </p>

      <div className="admin-reviews-toolbar">
        <label className="field admin-reviews-org">
          <span>Organization</span>
          <select
            value={orgSlug}
            onChange={(e) => setOrgSlug(e.target.value)}
            aria-label="Filter by organization"
          >
            {orgs.map((o) => (
              <option key={o.id} value={o.slug}>
                {o.name} ({o.slug})
              </option>
            ))}
          </select>
        </label>
        <label className="field admin-reviews-org">
          <span>Case</span>
          <select
            value={caseId}
            onChange={(e) => setCaseId(e.target.value)}
            aria-label="Filter by case"
            disabled={reviewCases.length === 0}
          >
            {reviewCases.length === 0 ? (
              <option value="">No open cases</option>
            ) : (
              reviewCases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                  {c.pendingCount > 0 ? ` · ${c.pendingCount} pending` : ""}
                </option>
              ))
            )}
          </select>
        </label>
        <Link to="/admin" className="btn btn-ghost">
          Back to publish
        </Link>
      </div>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      {loading ? (
        <p className="muted">Loading submissions…</p>
      ) : reviewCases.length === 0 ? (
        <p className="muted">
          No open cases for {selectedOrg?.name ?? orgSlug}. Publish a case, or finish accepting
          every trainee deliverable to clear the filter.
        </p>
      ) : (
        <>
          <section className="admin-reviews-section">
            <div className="case-detail-section-heading">
              <div>
                <p className="page-kicker">Pending</p>
                <h2>{selectedCase?.title ?? "Case"}</h2>
                {selectedCase && (
                  <p className="muted" style={{ margin: "0.35rem 0 0" }}>
                    Progress {selectedCase.acceptedPairs}/{selectedCase.expectedPairs} accepted
                    pairs · {selectedCase.pendingCount} awaiting review
                  </p>
                )}
              </div>
              <span className="case-detail-count">{pending.length}</span>
            </div>

            {pending.length === 0 && (
              <p className="muted">
                No pending uploads for this case yet. It stays in the filter until every trainee
                has every deliverable accepted.
              </p>
            )}

            <div className="admin-reviews-list">
              {pending.map((s) => (
                <article key={s.id} className="admin-review-card">
                  <header className="admin-review-card-head">
                    <div>
                      <h3>{s.deliverable_title}</h3>
                      <p className="muted">
                        {s.analyst_name} ({s.analyst_email})
                      </p>
                    </div>
                    <span className="status medium">{s.status.replaceAll("_", " ")}</span>
                  </header>

                  <div className="admin-review-files">
                    <p className="admin-review-files-label">Answer files</p>
                    {s.files.length === 0 ? (
                      <p className="muted">No files attached.</p>
                    ) : (
                      <ul>
                        {s.files.map((f) => (
                          <li key={f.id}>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              onClick={() => void downloadFile(s.id, f)}
                            >
                              Open {f.originalName}
                            </button>
                            <span className="muted">{formatBytes(Number(f.sizeBytes))}</span>
                            {fileErrors[f.id] && (
                              <p className="alert error" role="alert">
                                {fileErrors[f.id]}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="admin-review-actions">
                    <label className="field">
                      <span>Score (0–{s.max_score})</span>
                      <input
                        type="number"
                        min={0}
                        max={s.max_score}
                        step={1}
                        value={scores[s.id] ?? String(s.max_score)}
                        onChange={(e) =>
                          setScores((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                      />
                    </label>
                    <label className="field admin-review-notes">
                      <span>Reviewer note (optional)</span>
                      <input
                        type="text"
                        value={notes[s.id] ?? ""}
                        placeholder="Shown to the analyst with the result"
                        onChange={(e) =>
                          setNotes((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                      />
                    </label>
                    <div className="admin-review-buttons">
                      <button
                        type="button"
                        className="btn btn-accent"
                        disabled={busyId === s.id}
                        onClick={() => void submitReview(s, "accepted")}
                      >
                        {busyId === s.id ? "Saving…" : "Submit score"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={busyId === s.id}
                        onClick={() => void submitReview(s, "revision_requested")}
                      >
                        Request revision
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {scored.length > 0 && (
            <section className="admin-reviews-section">
              <div className="case-detail-section-heading">
                <div>
                  <p className="page-kicker">Already reviewed</p>
                  <h2>Scored on this case</h2>
                </div>
                <span className="case-detail-count">{scored.length}</span>
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>Analyst</th>
                    <th>Deliverable</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th>Files</th>
                  </tr>
                </thead>
                <tbody>
                  {scored.map((s) => (
                    <tr key={s.id}>
                      <td>{s.analyst_name}</td>
                      <td>{s.deliverable_title}</td>
                      <td>{s.status.replaceAll("_", " ")}</td>
                      <td>
                        {s.score != null ? `${s.score} / ${s.max_score}` : "—"}
                      </td>
                      <td className="stack-sm">
                        {s.files.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => void downloadFile(s.id, f)}
                          >
                            {f.originalName}
                          </button>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </div>
  );
}
