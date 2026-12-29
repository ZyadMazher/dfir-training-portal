import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, getToken } from "../lib/api";

type Question = {
  id: string;
  prompt: string;
  points: number;
  sort_order: number;
  solved: boolean;
};

type ChallengeFile = {
  id: string;
  original_name: string;
  size_bytes: number;
};

type ChallengeDetail = {
  id: string;
  title: string;
  difficulty: string;
  scenario_md: string;
  points: number;
  progress_status: string;
  score: number;
};

export function ChallengeDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [challenge, setChallenge] = useState<ChallengeDetail | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [files, setFiles] = useState<ChallengeFile[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    if (!id) return;
    setLoading(true);
    try {
      const data = await api<{
        challenge: ChallengeDetail;
        questions: Question[];
        files: ChallengeFile[];
      }>(`/api/challenges/${id}`);
      setChallenge(data.challenge);
      setQuestions(data.questions);
      setFiles(data.files);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load challenge");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  async function submitAnswer(e: FormEvent, questionId: string) {
    e.preventDefault();
    if (!id) return;
    setMessage(null);
    setError(null);
    try {
      const result = await api<{
        correct: boolean;
        alreadySolved: boolean;
        awardedPoints: number;
        challengeScore: number;
        challengeCompleted: boolean;
        unlockedNextId: string | null;
      }>(`/api/challenges/${id}/submit`, {
        method: "POST",
        body: JSON.stringify({ questionId, answer: answers[questionId] ?? "" }),
      });

      if (result.alreadySolved) {
        setMessage("Already recorded.");
      } else if (result.correct) {
        setMessage(`Correct — +${result.awardedPoints} points.`);
      } else {
        setMessage("Not quite — try another reading of the artifact.");
      }

      await load();

      if (result.challengeCompleted) {
        setMessage((prev) =>
          `${prev ?? ""} Briefing complete.${result.unlockedNextId ? " Next case unlocked." : ""}`.trim(),
        );
        if (result.unlockedNextId) {
          setTimeout(() => navigate(`/challenges/${result.unlockedNextId}`), 1200);
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Submit failed");
    }
  }

  async function downloadFile(fileId: string, name: string) {
    if (!id) return;
    const token = getToken();
    const res = await fetch(`/api/challenges/${id}/files/${fileId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setError("Download failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loading) return <p className="muted">Opening briefing…</p>;
  if (error && !challenge) {
    return (
      <div>
        <div className="alert error">{error}</div>
        <Link to="/challenges" className="btn btn-ghost">
          Back to path
        </Link>
      </div>
    );
  }
  if (!challenge) return null;

  return (
    <div>
      <div className="briefing-header">
        <div className="stack-sm" style={{ marginBottom: "0.85rem" }}>
          <Link to="/challenges" className="btn btn-ghost">
            ← Case path
          </Link>
          <span className={`status ${challenge.difficulty}`}>{challenge.difficulty}</span>
          <span className={`status ${challenge.progress_status}`}>{challenge.progress_status}</span>
          <span className="muted">
            Score {challenge.score}/{challenge.points}
          </span>
        </div>
        <p className="page-kicker">Case briefing</p>
        <h1 className="page-title">{challenge.title}</h1>
      </div>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="briefing-panel">
        <h2>Situation</h2>
        <div className="scenario">{challenge.scenario_md}</div>
      </section>

      <section className="briefing-panel">
        <h2>Evidence pack</h2>
        {files.length === 0 && <p className="muted">No artifacts attached.</p>}
        <div className="stack-sm">
          {files.map((f) => (
            <button
              key={f.id}
              type="button"
              className="btn btn-ghost"
              onClick={() => void downloadFile(f.id, f.original_name)}
            >
              Download {f.original_name}
            </button>
          ))}
        </div>
      </section>

      <section className="briefing-panel">
        <h2>Investigation checks</h2>
        {questions.map((q, index) => (
          <div key={q.id} className="question-block">
            <div className="stack-sm" style={{ marginBottom: "0.55rem" }}>
              <strong>
                {index + 1}. {q.prompt}
              </strong>
              <span className="muted">{q.points} pts</span>
              {q.solved && <span className="status completed">recorded</span>}
            </div>
            {q.solved ? (
              <p className="muted">Answer accepted.</p>
            ) : (
              <form onSubmit={(e) => void submitAnswer(e, q.id)} className="stack-sm">
                <input
                  className="answer-input"
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Your finding"
                  required
                />
                <button className="btn btn-accent" type="submit">
                  Submit finding
                </button>
              </form>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
