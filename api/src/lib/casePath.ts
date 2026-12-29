export type PathStatus = "locked" | "available" | "completed";

export type CasePathInput = {
  id: string;
  deliverableCount: number;
  /** Deliverables with a submission (submitted / under review / accepted / revision). */
  submittedCount: number;
};

/** Cases must already be ordered by path sequence (sort_order ASC). */
export function computeCasePathStatuses(cases: CasePathInput[]): Map<string, PathStatus> {
  const statuses = new Map<string, PathStatus>();
  let previousSubmitted = true;

  for (const row of cases) {
    const fullySubmitted =
      row.deliverableCount > 0 && row.submittedCount >= row.deliverableCount;

    if (fullySubmitted) {
      statuses.set(row.id, "completed");
      previousSubmitted = true;
      continue;
    }

    if (previousSubmitted) {
      statuses.set(row.id, "available");
      previousSubmitted = false;
      continue;
    }

    statuses.set(row.id, "locked");
    previousSubmitted = false;
  }

  return statuses;
}

export function isCaseFullySubmitted(
  deliverableCount: number,
  submittedCount: number,
): boolean {
  return deliverableCount > 0 && submittedCount >= deliverableCount;
}
