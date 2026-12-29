import { query } from "../db/pool.js";

export type CaseAccessStatus = "none" | "pending" | "approved" | "denied";

export async function getCaseAccessStatus(
  caseId: string,
  userId: string,
): Promise<CaseAccessStatus> {
  const result = await query<{ status: CaseAccessStatus }>(
    `SELECT status FROM case_access_requests WHERE case_id = $1 AND user_id = $2`,
    [caseId, userId],
  );
  return result.rows[0]?.status ?? "none";
}

/** Users who already submitted work on a case keep access when the approval gate is introduced. */
export async function approveAccessForExistingWork(): Promise<void> {
  await query(
    `INSERT INTO case_access_requests (case_id, user_id, organization_id, status, decided_at)
     SELECT DISTINCT d.case_id, s.user_id, c.organization_id, 'approved', NOW()
     FROM submissions s
     JOIN deliverables d ON d.id = s.deliverable_id
     JOIN cases c ON c.id = d.case_id
     ON CONFLICT (case_id, user_id) DO NOTHING`,
  );
}
