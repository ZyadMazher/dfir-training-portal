import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api, ApiError } from "../lib/api";

type PathStatus = "locked" | "available" | "completed";

type Org = { id: string; name: string; slug: string };

type CaseItem = {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  status: string;
  due_at: string | null;
  published_at: string | null;
  organization_id: string;
  org_name?: string;
  max_points: number;
  earned_points: number;
  deliverable_count: number;
  accepted_count: number;
  sort_order: number;
  path_status: PathStatus;
  access_status: "none" | "pending" | "approved" | "denied";
};

const ORG_NAME_TONES = 8;

function orgNameTone(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % ORG_NAME_TONES;
}

export function CasesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "platform_admin";
  const isOrgAdmin = user?.role === "org_admin";
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgFilter, setOrgFilter] = useState("acme");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        if (isAdmin) {
          const [caseData, orgData] = await Promise.all([
            api<{ cases: CaseItem[] }>("/api/cases"),
            api<{ organizations: Org[] }>("/api/admin/organizations"),
          ]);
          if (cancelled) return;
          setCases(caseData.cases);
          const clients = orgData.organizations.filter((o) => o.slug !== "platform");
          setOrgs(clients);
          setOrgFilter((current) => {
            if (current === "all") return current;
            if (clients.some((o) => o.slug === current)) return current;
            return clients.find((o) => o.slug === "acme")?.slug ?? clients[0]?.slug ?? "all";
          });
        } else {
          const data = await api<{ cases: CaseItem[] }>("/api/cases");
          if (cancelled) return;
          setCases(data.cases);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Failed to load");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const visibleCases = useMemo(() => {
    if (!isAdmin || orgFilter === "all") return cases;
    const org = orgs.find((o) => o.slug === orgFilter);
    if (!org) return cases;
    return cases.filter((c) => c.organization_id === org.id);
  }, [cases, isAdmin, orgFilter, orgs]);

  if (loading) {
    return (
      <div className="cases-landing cases-page-state">
        <p>Loading secure workspace…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="cases-landing cases-page-state">
        <div className="alert error">{error}</div>
      </div>
    );
  }

  const nextUp = !isAdmin && !isOrgAdmin
    ? visibleCases.find((c) => c.path_status === "available")
    : undefined;
  const availableCount = isAdmin || isOrgAdmin
    ? visibleCases.length
    : visibleCases.filter((c) => c.path_status !== "locked").length;
  const selectedOrg = orgs.find((o) => o.slug === orgFilter);

  return (
    <div className="cases-landing">
      <div className="cases-landing-inner">
        <section className="portal-hero portal-hero--cases">
          <div className="portal-hero-content">
            <p className="portal-hero-kicker">
              {isAdmin ? "DFIR cross-org desk" : "DFIR training path"}
            </p>
            <h1 className="portal-hero-title">Training cases</h1>
            <p className="portal-hero-lead">
              {isAdmin
                ? "Review published and draft labs across client organizations. Filter by org to inspect that client’s path."
                : isOrgAdmin
                  ? "Every published case for your organization. You can read them all; your analysts do the uploads."
                  : "Cases unlock in order — request access to the next case, and it opens once DFIR approves. Submit every deliverable to move to the next stage."}
            </p>
          </div>
          <div className="portal-hero-summary" aria-label={`${availableCount} open cases`}>
            <strong>{String(availableCount).padStart(2, "0")}</strong>
            <span>{isAdmin ? "Cases in view" : "Open on path"}</span>
          </div>
        </section>

        <section className="cases-desk">
          <div className="cases-section-heading">
            <div>
              <p className="page-kicker">Case desk</p>
              <h2>
                {isAdmin
                  ? orgFilter === "all"
                    ? "All client organizations"
                    : (selectedOrg?.name ?? "Organization cases")
                  : "Your staged path"}
              </h2>
            </div>
            {isAdmin && (
              <label className="field cases-org-filter">
                <span>Organization</span>
                <select
                  value={orgFilter}
                  onChange={(e) => setOrgFilter(e.target.value)}
                  aria-label="Filter cases by organization"
                >
                  <option value="all">All organizations</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.slug}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {nextUp && (
            <p className="cases-next-up">
              Up next: <strong>{nextUp.title}</strong>
            </p>
          )}

          {visibleCases.length === 0 && (
            <p className="cases-empty">
              {isAdmin ? "No cases for this organization filter." : "No published cases yet."}
            </p>
          )}

          <ul className="case-path">
            {visibleCases.map((c, index) => {
              const pathStatus = isAdmin || isOrgAdmin ? "available" : c.path_status;
              const locked = pathStatus === "locked";
              const body = (
                <>
                  <div className="case-rail">
                    <span className="case-index">{String(index + 1).padStart(2, "0")}</span>
                  </div>
                  <div className="case-body">
                    <div className="case-meta">
                      <span className={`status ${pathStatus}`}>{pathStatus}</span>
                      {c.org_name && (
                        <span className={`case-org-name case-org-name--${orgNameTone(c.org_name)}`}>
                          {c.org_name}
                        </span>
                      )}
                      <span className="case-pts" aria-label={`${c.max_points} points available`}>
                        <span>{c.max_points}</span>
                        <span className="case-pts-unit">PTS</span>
                      </span>
                    </div>
                    <h2 className="case-title">{c.title}</h2>
                    {c.summary && <p className="muted">{c.summary}</p>}
                    {c.due_at && (
                      <p className="case-due">
                        Due {new Date(c.due_at).toLocaleDateString()}
                      </p>
                    )}
                    <div className="case-actions">
                      {locked ? (
                        <span className="muted">Locked until you submit every deliverable on the previous case</span>
                      ) : isAdmin || isOrgAdmin || c.access_status === "approved" ? (
                        <span className="btn btn-accent">
                          {isOrgAdmin
                            ? "View case"
                            : pathStatus === "completed"
                              ? "Review case"
                              : "Open case"}
                        </span>
                      ) : c.access_status === "pending" ? (
                        <span className="muted">Access requested · waiting for DFIR approval</span>
                      ) : (
                        <span className="btn btn-accent">Request access</span>
                      )}
                    </div>
                  </div>
                </>
              );

              return (
                <li key={c.id} className={`case-step is-${pathStatus}`}>
                  {locked ? (
                    <div className="case-step-link case-step-link--locked">{body}</div>
                  ) : (
                    <Link to={`/cases/${c.id}`} className="case-step-link">
                      {body}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
