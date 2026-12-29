import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";

type AdminCase = {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  body_md: string;
  status: "draft" | "published" | "closed";
  due_at: string | null;
  org_name: string;
  organization_id: string;
};

type Org = { id: string; name: string; slug: string };

const ALL_ORGS = "all";

function toLocalDateTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function AdminPage() {
  const [cases, setCases] = useState<AdminCase[]>([]);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingCase, setEditingCase] = useState<AdminCase | null>(null);
  const editPanelRef = useRef<HTMLElement | null>(null);

  const [caseOrgFilter, setCaseOrgFilter] = useState("all");
  const [caseStatusFilter, setCaseStatusFilter] = useState("all");
  const [orgId, setOrgId] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [deliverableTitle, setDeliverableTitle] = useState("Incident report");
  const [deliverableInstructions, setDeliverableInstructions] = useState("");
  const [deliverableMaxScore, setDeliverableMaxScore] = useState(100);
  const [evidenceLinkLabel, setEvidenceLinkLabel] = useState("");
  const [evidenceLinkUrl, setEvidenceLinkUrl] = useState("");

  const reload = useCallback(async () => {
    const [c, o] = await Promise.all([
      api<{ cases: AdminCase[] }>("/api/admin/cases"),
      api<{ organizations: Org[] }>("/api/admin/organizations"),
    ]);
    setCases(c.cases);
    setOrgs(o.organizations);
    const preferred =
      o.organizations.find((org) => org.slug !== "platform") ?? o.organizations[0];
    if (preferred) {
      setOrgId((current) => {
        if (current && o.organizations.some((org) => org.id === current)) return current;
        return preferred.id;
      });
    }
  }, []);

  useEffect(() => {
    reload()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, [reload]);

  useEffect(() => {
    if (!editingCase) return;
    const timer = window.setTimeout(() => {
      editPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [editingCase?.id]);

  function startEditingCase(caseRow: AdminCase) {
    setEditingCase({ ...caseRow, due_at: toLocalDateTime(caseRow.due_at) });
  }

  async function createCaseFor(organizationId: string) {
    const created = await api<{ id: string; slug?: string }>("/api/admin/cases", {
      method: "POST",
      body: JSON.stringify({
        organizationId,
        title,
        summary,
        deliverables: deliverableTitle
          ? [
              {
                title: deliverableTitle,
                instructions: deliverableInstructions,
                maxScore: deliverableMaxScore,
              },
            ]
          : [],
      }),
    });

    if (evidenceLinkLabel && evidenceLinkUrl) {
      await api(`/api/admin/cases/${created.id}/evidence/link`, {
        method: "POST",
        body: JSON.stringify({
          label: evidenceLinkLabel,
          externalUrl: evidenceLinkUrl,
        }),
      });
    }
    return created;
  }

  async function createCase(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      if (orgId === ALL_ORGS) {
        const clients = orgs.filter((o) => o.slug !== "platform");
        const failed: string[] = [];
        let made = 0;
        for (const org of clients) {
          try {
            await createCaseFor(org.id);
            made += 1;
          } catch {
            failed.push(org.name);
          }
        }
        if (failed.length > 0) {
          setError(`Created ${made} drafts. Failed for: ${failed.join(", ")}.`);
        } else {
          setMessage(`Training case created as a draft for all ${made} client organizations.`);
        }
        if (made === 0) return;
      } else {
        const created = await createCaseFor(orgId);
        setMessage(
          created.slug
            ? `Training case created (draft): ${created.slug}`
            : `Training case created (draft): ${created.id}`,
        );
      }
      setTitle("");
      setSummary("");
      setDeliverableMaxScore(100);
      setEvidenceLinkLabel("");
      setEvidenceLinkUrl("");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Create failed");
    }
  }

  async function publish(id: string) {
    setError(null);
    try {
      await api(`/api/admin/cases/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "published" }),
      });
      setMessage("Case published.");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Publish failed");
    }
  }

  async function saveCase(e: FormEvent) {
    e.preventDefault();
    if (!editingCase) return;

    setError(null);
    setMessage(null);
    try {
      await api(`/api/admin/cases/${editingCase.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editingCase.title,
          summary: editingCase.summary ?? "",
          bodyMd: editingCase.body_md,
          status: editingCase.status,
          dueAt: editingCase.due_at
            ? new Date(editingCase.due_at).toISOString()
            : null,
        }),
      });
      setMessage("Case updated.");
      setEditingCase(null);
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed");
    }
  }

  async function deleteCase(caseRow: AdminCase) {
    if (caseRow.status === "published") {
      setError("Close the published case before deleting it.");
      return;
    }
    const confirmed = window.confirm(
      `Delete "${caseRow.title}"? This permanently removes its evidence, deliverables, and submissions.`,
    );
    if (!confirmed) return;

    setError(null);
    setMessage(null);
    try {
      await api(`/api/admin/cases/${caseRow.id}`, { method: "DELETE" });
      if (editingCase?.id === caseRow.id) setEditingCase(null);
      setMessage("Case deleted.");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Delete failed");
    }
  }

  const caseOrgs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of cases) seen.set(row.organization_id, row.org_name);
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [cases]);

  const visibleCases = useMemo(() => {
    return cases.filter((row) => {
      if (caseOrgFilter !== "all" && row.organization_id !== caseOrgFilter) return false;
      if (caseStatusFilter !== "all" && row.status !== caseStatusFilter) return false;
      return true;
    });
  }, [cases, caseOrgFilter, caseStatusFilter]);

  if (loading) return <p className="muted">Loading admin…</p>;

  return (
    <div>
      <p className="page-kicker">Platform admin</p>
      <h1 className="page-title">Publish cases</h1>
      <p className="page-lead muted">
        Publish DFIR training cases per client org and set max points per deliverable. Score client
        uploads on the Reviews page.
      </p>

      <div className="stack-sm" style={{ marginBottom: "1rem" }}>
        <Link to="/admin/reviews" className="btn btn-accent">
          Open submission reviews
        </Link>
      </div>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="card" style={{ marginBottom: "1rem" }}>
        <h2>Cases</h2>
        <div className="admin-reviews-toolbar">
          <label className="field admin-reviews-org">
            <span>Organization</span>
            <select
              value={caseOrgFilter}
              onChange={(e) => setCaseOrgFilter(e.target.value)}
              aria-label="Filter cases by organization"
            >
              <option value="all">All organizations</option>
              {caseOrgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field admin-reviews-org">
            <span>Status</span>
            <select
              value={caseStatusFilter}
              onChange={(e) => setCaseStatusFilter(e.target.value)}
              aria-label="Filter cases by status"
            >
              <option value="all">All statuses</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="closed">Closed</option>
            </select>
          </label>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Organization</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visibleCases.length === 0 && (
              <tr>
                <td colSpan={4} className="muted">
                  No cases match this filter.
                </td>
              </tr>
            )}
            {visibleCases.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link to={`/cases/${c.id}`}>{c.title}</Link>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>{c.slug}</div>
                </td>
                <td>{c.org_name}</td>
                <td>
                  <span className={`badge ${c.status === "published" ? "completed" : "locked"}`}>
                    {c.status}
                  </span>
                </td>
                <td className="stack-sm">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => startEditingCase(c)}
                  >
                    Edit
                  </button>
                  {c.status !== "published" && (
                    <button type="button" className="btn" onClick={() => void publish(c.id)}>
                      Publish
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={c.status === "published"}
                    title={c.status === "published" ? "Close this case before deleting it" : "Delete case"}
                    onClick={() => void deleteCase(c)}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {editingCase && (
        <section
          ref={editPanelRef}
          className="card admin-edit-case-panel"
          style={{ marginBottom: "1rem" }}
        >
          <h2>Edit case</h2>
          <p className="muted">Organization: {editingCase.org_name}</p>
          <form onSubmit={(e) => void saveCase(e)}>
            <label className="field">
              <span>Title</span>
              <input
                value={editingCase.title}
                onChange={(e) => setEditingCase({ ...editingCase, title: e.target.value })}
                required
              />
            </label>
            <p className="muted" style={{ marginTop: "-0.5rem", fontSize: "0.85rem" }}>
              Slug (auto): {editingCase.slug}
            </p>
            <label className="field">
              <span>Summary</span>
              <input
                value={editingCase.summary ?? ""}
                onChange={(e) => setEditingCase({ ...editingCase, summary: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Report body (markdown)</span>
              <textarea
                value={editingCase.body_md}
                onChange={(e) => setEditingCase({ ...editingCase, body_md: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Status</span>
              <select
                value={editingCase.status}
                onChange={(e) =>
                  setEditingCase({
                    ...editingCase,
                    status: e.target.value as AdminCase["status"],
                  })
                }
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <label className="field">
              <span>Due date (optional)</span>
              <input
                type="datetime-local"
                value={editingCase.due_at ?? ""}
                onChange={(e) => setEditingCase({ ...editingCase, due_at: e.target.value || null })}
              />
            </label>
            <div className="stack-sm">
              <button className="btn btn-accent" type="submit">Save changes</button>
              <button className="btn btn-ghost" type="button" onClick={() => setEditingCase(null)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="card">
        <h2>Create case (draft)</h2>
        <form onSubmit={(e) => void createCase(e)}>
          <label className="field">
            <span>Client organization</span>
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)} required>
              <option value={ALL_ORGS}>All organizations</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.slug === "platform" ? `${o.name} (platform — prefer clients)` : o.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} required />
          </label>
          <label className="field">
            <span>Summary</span>
            <input value={summary} onChange={(e) => setSummary(e.target.value)} />
          </label>
          <label className="field">
            <span>Deliverable title</span>
            <input value={deliverableTitle} onChange={(e) => setDeliverableTitle(e.target.value)} />
          </label>
          <label className="field">
            <span>Deliverable instructions</span>
            <textarea value={deliverableInstructions} onChange={(e) => setDeliverableInstructions(e.target.value)} />
          </label>
          <label className="field">
            <span>Max points for this deliverable</span>
            <input
              type="number"
              min={0}
              max={10000}
              value={deliverableMaxScore}
              onChange={(e) => setDeliverableMaxScore(Number(e.target.value))}
              required
            />
          </label>
          <label className="field">
            <span>Large evidence link label (optional)</span>
            <input value={evidenceLinkLabel} onChange={(e) => setEvidenceLinkLabel(e.target.value)} />
          </label>
          <label className="field">
            <span>Large evidence URL (optional)</span>
            <input type="url" value={evidenceLinkUrl} onChange={(e) => setEvidenceLinkUrl(e.target.value)} />
          </label>
          <button className="btn btn-accent" type="submit">Save draft</button>
        </form>
      </section>
    </div>
  );
}
