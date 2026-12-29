import { writeFileSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcryptjs";
import { pool, query } from "./pool.js";
import { ensureDirectory, evidenceDir, submissionDir } from "../lib/storage.js";
import { approveAccessForExistingWork } from "../lib/caseAccess.js";

type CaseSeed = {
  title: string;
  slug: string;
  summary: string;
  body: string;
  deliverableTitle?: string;
  deliverableInstructions?: string;
  maxScore?: number;
};

type ClientSeed = {
  name: string;
  slug: string;
  email: string;
  displayName: string;
  cases: CaseSeed[];
  ticketTitle: string;
  ticketBody: string;
  urgency: "low" | "medium" | "high" | "critical";
};

const acmeCases: CaseSeed[] = [
  {
    title: "Phishing Incident — Q1 2026",
    slug: "phishing-q1-2026",
    summary: "Sanitized phishing investigation for Acme finance team.",
    body: [
      "## Situation",
      "",
      "Finance received a suspicious payroll reset email. Review the evidence pack and submit your incident report.",
      "",
      "> All names and domains in this case are fictional training data.",
    ].join("\n"),
  },
  {
    title: "Suspicious PowerShell on Finance Laptop",
    slug: "suspicious-powershell-finance",
    summary: "Endpoint alert: encoded PowerShell spawned from Outlook on an Acme laptop.",
    body: [
      "## Situation",
      "",
      "EDR flagged `powershell.exe -enc ...` shortly after a user opened an attachment.",
      "Build a short triage note: process tree, persistence checks, and next containment steps.",
    ].join("\n"),
    deliverableTitle: "Triage note",
    deliverableInstructions:
      "Upload a short triage note (PDF/TXT). Include process tree highlights and recommended containment.",
    maxScore: 80,
  },
  {
    title: "Impossible Travel — VPN Login",
    slug: "impossible-travel-vpn",
    summary: "Same Acme account authenticated from Cairo and Singapore within 20 minutes.",
    body: [
      "## Situation",
      "",
      "Identity alerts show overlapping VPN sessions from distant geos.",
      "Decide whether this is travel, proxy abuse, or credential theft — and what to disable first.",
    ].join("\n"),
    deliverableTitle: "Identity response plan",
    deliverableInstructions:
      "Upload your response plan: signals reviewed, account actions, and user communication steps.",
    maxScore: 90,
  },
  {
    title: "Cloud Storage Exfil Spike",
    slug: "cloud-storage-exfil",
    summary: "Unusual SharePoint / OneDrive download volume from a contractor account.",
    body: [
      "## Situation",
      "",
      "DLP and cloud audit logs show a burst of downloads outside business hours.",
      "Map what left the tenant and propose containment plus legal/hold considerations.",
    ].join("\n"),
    deliverableTitle: "Exfil assessment",
    deliverableInstructions:
      "Upload an assessment covering scope of data touched, urgency, and recommended holds.",
    maxScore: 100,
  },
  {
    title: "Ransomware Canary — File Server",
    slug: "ransomware-canary-fileserver",
    summary: "Canary files renamed on Acme file share; backup jobs still succeeding.",
    body: [
      "## Situation",
      "",
      "A canary monitor fired on `\\\\files\\finance`. No widespread encryption yet.",
      "Prioritize isolation, evidence preservation, and go / no-go for full IR escalation.",
    ].join("\n"),
    deliverableTitle: "IR escalation brief",
    deliverableInstructions:
      "Upload a one-page escalation brief for DFIR leadership with immediate actions and owners.",
    maxScore: 100,
  },
];

const clients: ClientSeed[] = [
  {
    name: "Acme Corp (Demo Customer)",
    slug: "acme",
    email: "analyst@acme.local",
    displayName: "Maya Chen",
    cases: acmeCases,
    ticketTitle: "Unable to download evidence pack",
    ticketBody:
      "The phishing case evidence download fails for our finance analyst account. Please advise.",
    urgency: "high",
  },
  {
    name: "Globex Industries",
    slug: "globex",
    email: "analyst@globex.local",
    displayName: "Globex Analyst",
    cases: [
      {
        title: "Ransomware Tabletop — Plant Floor",
        slug: "ransomware-plant-floor",
        summary: "Operational technology tabletop for Globex manufacturing sites.",
        body: "## Situation\n\nA ransomware note appeared on an engineering workstation. Document containment steps and recommended recovery actions.",
      },
    ],
    ticketTitle: "Need larger upload limit for PCAP",
    ticketBody: "Our network capture is ~180 MB. Can DFIR raise the deliverable size limit?",
    urgency: "medium",
  },
  {
    name: "Initech Solutions",
    slug: "initech",
    email: "analyst@initech.local",
    displayName: "Initech Analyst",
    cases: [
      {
        title: "Business Email Compromise — AP Team",
        slug: "bec-ap-team",
        summary: "Vendor payment redirect attempt against Initech accounts payable.",
        body: "## Situation\n\nAP almost wired funds to a lookalike IBAN. Reconstruct the email path and list IOCs for the SOC playbook.",
      },
    ],
    ticketTitle: "Clarify report template",
    ticketBody: "Is there a preferred DFIR report format for BEC cases, or is free-form PDF OK?",
    urgency: "low",
  },
  {
    name: "Umbrella Retail",
    slug: "umbrella",
    email: "analyst@umbrella.local",
    displayName: "Umbrella Analyst",
    cases: [
      {
        title: "POS Malware Hunt — Store 214",
        slug: "pos-malware-store-214",
        summary: "Suspected card-skimming malware on a single store POS lane.",
        body: "## Situation\n\nStore 214 reported intermittent network spikes at POS. Triage whether malware is present and what data may have left the lane.",
      },
    ],
    ticketTitle: "Evidence link expired",
    ticketBody: "The external forensic pack link returns 404. Please re-publish or re-upload.",
    urgency: "critical",
  },
  {
    name: "Stark Logistics",
    slug: "stark",
    email: "analyst@stark.local",
    displayName: "Stark Analyst",
    cases: [
      {
        title: "VPN Credential Stuffing Wave",
        slug: "vpn-credential-stuffing",
        summary: "High volume failed VPN logins targeting Stark remote workforce.",
        body: "## Situation\n\nAuth logs show credential stuffing against the corporate VPN. Summarize attacker patterns and hardening recommendations.",
      },
    ],
    ticketTitle: "Cannot see published case on mobile",
    ticketBody: "Case list loads on desktop but stays blank on Safari iOS. Confirm if mobile is supported.",
    urgency: "medium",
  },
];

async function insertPublishedCase(args: {
  organizationId: string;
  adminUserId: string;
  clientSlug: string;
  caseSeed: CaseSeed;
  sortOrder: number;
}): Promise<{ caseId: string; deliverableId: string }> {
  const { organizationId, adminUserId, clientSlug, caseSeed, sortOrder } = args;
  const maxScore = caseSeed.maxScore ?? 100;
  const deliverableTitle = caseSeed.deliverableTitle ?? "Incident report";
  const deliverableInstructions =
    caseSeed.deliverableInstructions ??
    "Upload your completed incident report (PDF or Word). Include timeline, IOCs, and recommended actions.";

  const caseRow = await query<{ id: string }>(
    `INSERT INTO cases (organization_id, title, slug, summary, body_md, status, published_at, created_by, sort_order)
     VALUES ($1, $2, $3, $4, $5, 'published', NOW(), $6, $7)
     RETURNING id`,
    [
      organizationId,
      caseSeed.title,
      caseSeed.slug,
      caseSeed.summary,
      caseSeed.body,
      adminUserId,
      sortOrder,
    ],
  );

  const deliverable = await query<{ id: string }>(
    `INSERT INTO deliverables (case_id, title, instructions, max_size_mb, max_score, allowed_extensions, sort_order)
     VALUES ($1, $2, $3, 100, $4, 'pdf,doc,docx,zip,txt', 1)
     RETURNING id`,
    [caseRow.rows[0].id, deliverableTitle, deliverableInstructions, maxScore],
  );

  await query(
    `INSERT INTO case_evidence (case_id, kind, label, external_url, sort_order)
     VALUES ($1, 'external_link', $2, $3, 1)`,
    [
      caseRow.rows[0].id,
      "Reference pack (external demo link)",
      `https://example.com/demo-pack-${clientSlug}-${caseSeed.slug}`,
    ],
  );

  return { caseId: caseRow.rows[0].id, deliverableId: deliverable.rows[0].id };
}

async function addTextSubmission(args: {
  organizationId: string;
  caseId: string;
  deliverableId: string;
  userId: string;
  fileName: string;
  body: string;
  status: "submitted" | "accepted" | "revision_requested";
  score?: number | null;
  reviewerNotes?: string | null;
  submittedDaysAgo?: number;
  reviewedDaysAgo?: number;
}): Promise<string> {
  const submittedOffset = args.submittedDaysAgo ?? 1;
  const reviewedOffset = args.reviewedDaysAgo ?? 0;
  const score = args.status === "accepted" ? (args.score ?? 0) : null;
  const notes = args.reviewerNotes ?? null;

  const submission = await query<{ id: string }>(
    `INSERT INTO submissions (
       deliverable_id, user_id, status, score, reviewer_notes, submitted_at, reviewed_at
     ) VALUES (
       $1, $2, $3, $4, $5,
       NOW() - ($6::text || ' days')::interval,
       CASE WHEN $3 IN ('accepted', 'revision_requested')
         THEN NOW() - ($7::text || ' days')::interval
         ELSE NULL
       END
     )
     RETURNING id`,
    [
      args.deliverableId,
      args.userId,
      args.status,
      score,
      notes,
      String(submittedOffset),
      String(reviewedOffset),
    ],
  );

  const submissionId = submission.rows[0].id;
  const destDir = submissionDir(args.organizationId, args.caseId, submissionId);
  await ensureDirectory(destDir);
  writeFileSync(join(destDir, args.fileName), args.body, "utf8");
  await query(
    `INSERT INTO submission_files (submission_id, original_name, stored_name, mime_type, size_bytes)
     VALUES ($1, $2, $3, 'text/plain', $4)`,
    [
      submissionId,
      args.fileName,
      args.fileName,
      Buffer.byteLength(args.body, "utf8"),
    ],
  );
  return submissionId;
}

/** Wipes and recreates demo orgs, cases, and users (local / Docker bootstrap). */
export async function seedDatabase() {
  await query("DELETE FROM audit_logs");
  await query("DELETE FROM tickets");
  await query("DELETE FROM user_awards");
  await query("DELETE FROM case_access_requests");
  await query("DELETE FROM submission_files");
  await query("DELETE FROM submissions");
  await query("DELETE FROM deliverables");
  await query("DELETE FROM case_evidence");
  await query("DELETE FROM cases");
  await query("DELETE FROM users");
  await query("DELETE FROM organizations");
  // award_definitions kept / upserted by ensureAwardDefinitions during runtime

  const platformOrg = await query<{ id: string }>(
    `INSERT INTO organizations (name, slug) VALUES ('DFIR Team', 'platform') RETURNING id`,
  );

  const adminPassword = await bcrypt.hash("Admin123!", 10);
  const customerPassword = await bcrypt.hash("Customer123!", 10);

  const admin = await query<{ id: string }>(
    `INSERT INTO users (organization_id, email, password_hash, display_name, role)
     VALUES ($1, $2, $3, $4, 'platform_admin')
     RETURNING id`,
    [platformOrg.rows[0].id, "admin@dfir.local", adminPassword, "DFIR Admin"],
  );

  console.log("Seed complete (v2 multi-tenant demo).");
  console.log("Platform admin: admin@dfir.local / Admin123!");
  console.log("Client analysts (password Customer123!):");

  const acmeExtraUsers: Array<{
    email: string;
    displayName: string;
    role: "analyst" | "org_admin";
  }> = [
    { email: "jordan@acme.local", displayName: "Jordan Blake", role: "analyst" },
    { email: "priya@acme.local", displayName: "Priya Nair", role: "analyst" },
    { email: "sam@acme.local", displayName: "Sam Ortiz", role: "analyst" },
    { email: "lee@acme.local", displayName: "Lee Okonkwo", role: "analyst" },
  ];

  for (const [index, client] of clients.entries()) {
    const org = await query<{ id: string }>(
      `INSERT INTO organizations (name, slug) VALUES ($1, $2) RETURNING id`,
      [client.name, client.slug],
    );

    const analyst = await query<{ id: string }>(
      `INSERT INTO users (organization_id, email, password_hash, display_name, role)
       VALUES ($1, $2, $3, $4, 'analyst')
       RETURNING id`,
      [org.rows[0].id, client.email, customerPassword, client.displayName],
    );

    const acmeCasePath: Array<{ caseId: string; deliverableId: string; slug: string }> = [];

    for (const [caseIndex, caseSeed] of client.cases.entries()) {
      const created = await insertPublishedCase({
        organizationId: org.rows[0].id,
        adminUserId: admin.rows[0].id,
        clientSlug: client.slug,
        caseSeed,
        sortOrder: caseIndex + 1,
      });
      if (client.slug === "acme") {
        acmeCasePath.push({ ...created, slug: caseSeed.slug });
      }
    }

    if (client.slug === "acme" && acmeCasePath.length > 0) {
      const phishing = acmeCasePath[0];
      const evidenceDirectory = evidenceDir(org.rows[0].id, phishing.caseId);
      await ensureDirectory(evidenceDirectory);
      const evidencePath = join(evidenceDirectory, "phish-report-demo.txt");
      writeFileSync(
        evidencePath,
        [
          "DFIR Training Portal — Evidence artifact (sanitized)",
          "From: IT Support <it-support@acme-mail-secure.com>",
          "Reply-To: payroll-help@evil-cdn.example",
          "Authentication-Results: dkim=fail; spf=fail",
        ].join("\n"),
        "utf8",
      );

      await query(
        `INSERT INTO case_evidence (case_id, kind, label, stored_name, original_name, mime_type, size_bytes, sort_order)
         VALUES ($1, 'upload', $2, $3, $4, 'text/plain', $5, 2)`,
        [
          phishing.caseId,
          "Email headers excerpt",
          "phish-report-demo.txt",
          "phish-report-demo.txt",
          120,
        ],
      );

      const iocDeliverable = await query<{ id: string }>(
        `INSERT INTO deliverables (case_id, title, instructions, max_size_mb, max_score, allowed_extensions, sort_order)
         VALUES ($1, $2, $3, 50, 50, 'pdf,doc,docx,txt', 2)
         RETURNING id`,
        [
          phishing.caseId,
          "IOC shortlist",
          "List the top IOCs from the phishing evidence in a short text or PDF note.",
        ],
      );

      const team: Array<{ id: string; email: string; displayName: string }> = [
        {
          id: analyst.rows[0].id,
          email: client.email,
          displayName: client.displayName,
        },
      ];

      for (const extra of acmeExtraUsers) {
        const created = await query<{ id: string }>(
          `INSERT INTO users (organization_id, email, password_hash, display_name, role)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [org.rows[0].id, extra.email, customerPassword, extra.displayName, extra.role],
        );
        team.push({
          id: created.rows[0].id,
          email: extra.email,
          displayName: extra.displayName,
        });
      }

      // Org admin: views Acme's cases and the Team dashboard, never uploads.
      await query(
        `INSERT INTO users (organization_id, email, password_hash, display_name, role)
         VALUES ($1, 'boss@acme.local', $2, 'Acme Lead', 'org_admin')`,
        [org.rows[0].id, customerPassword],
      );

      const maya = team[0];
      const jordan = team[1];
      const priya = team[2];
      const sam = team[3];
      const lee = team[4];

      // Maya — case 1 fully submitted/accepted (unlocks case 2), case 2 pending review
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: phishing.deliverableId,
        userId: maya.id,
        fileName: "maya-incident-report.txt",
        body: "Maya Chen — phishing incident report (accepted demo).",
        status: "accepted",
        score: 88,
        reviewerNotes: "Strong timeline and clear containment steps.",
        submittedDaysAgo: 5,
        reviewedDaysAgo: 4,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: iocDeliverable.rows[0].id,
        userId: maya.id,
        fileName: "maya-ioc-shortlist.txt",
        body: "Maya IOC shortlist:\n- evil-cdn.example\n- acme-mail-secure.com",
        status: "accepted",
        score: 45,
        reviewerNotes: "Good IOC coverage.",
        submittedDaysAgo: 5,
        reviewedDaysAgo: 4,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: acmeCasePath[1].caseId,
        deliverableId: acmeCasePath[1].deliverableId,
        userId: maya.id,
        fileName: "maya-powershell-triage.txt",
        body: "Maya — PowerShell triage note awaiting DFIR review.",
        status: "submitted",
        submittedDaysAgo: 1,
      });

      // Jordan — case 1 incident report pending (Reviews queue)
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: phishing.deliverableId,
        userId: jordan.id,
        fileName: "jordan-incident-report.txt",
        body: "Jordan Blake — phishing report pending DFIR score.",
        status: "submitted",
        submittedDaysAgo: 0,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: iocDeliverable.rows[0].id,
        userId: jordan.id,
        fileName: "jordan-ioc-shortlist.txt",
        body: "Jordan IOC shortlist — pending.",
        status: "submitted",
        submittedDaysAgo: 0,
      });

      // Priya — ahead on path: cases 1–2 accepted, case 3 pending
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: phishing.deliverableId,
        userId: priya.id,
        fileName: "priya-incident-report.txt",
        body: "Priya Nair — phishing report.",
        status: "accepted",
        score: 95,
        reviewerNotes: "Excellent write-up.",
        submittedDaysAgo: 8,
        reviewedDaysAgo: 7,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: iocDeliverable.rows[0].id,
        userId: priya.id,
        fileName: "priya-ioc-shortlist.txt",
        body: "Priya IOC shortlist.",
        status: "accepted",
        score: 50,
        reviewerNotes: "Full marks.",
        submittedDaysAgo: 8,
        reviewedDaysAgo: 7,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: acmeCasePath[1].caseId,
        deliverableId: acmeCasePath[1].deliverableId,
        userId: priya.id,
        fileName: "priya-powershell-triage.txt",
        body: "Priya — PowerShell triage accepted.",
        status: "accepted",
        score: 76,
        reviewerNotes: "Solid process tree notes.",
        submittedDaysAgo: 4,
        reviewedDaysAgo: 3,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: acmeCasePath[2].caseId,
        deliverableId: acmeCasePath[2].deliverableId,
        userId: priya.id,
        fileName: "priya-vpn-response.txt",
        body: "Priya — impossible travel response plan pending review.",
        status: "submitted",
        submittedDaysAgo: 1,
      });

      // Sam (org admin) — case 1 mixed: report accepted, IOC pending
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: phishing.deliverableId,
        userId: sam.id,
        fileName: "sam-incident-report.txt",
        body: "Sam Ortiz — phishing report.",
        status: "accepted",
        score: 70,
        reviewerNotes: "Adequate; tighten IOC section next time.",
        submittedDaysAgo: 3,
        reviewedDaysAgo: 2,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: iocDeliverable.rows[0].id,
        userId: sam.id,
        fileName: "sam-ioc-shortlist.txt",
        body: "Sam IOC shortlist — awaiting score.",
        status: "submitted",
        submittedDaysAgo: 1,
      });

      // Lee — case 1 both pending
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: phishing.deliverableId,
        userId: lee.id,
        fileName: "lee-incident-report.txt",
        body: "Lee Okonkwo — phishing report pending.",
        status: "submitted",
        submittedDaysAgo: 0,
      });
      await addTextSubmission({
        organizationId: org.rows[0].id,
        caseId: phishing.caseId,
        deliverableId: iocDeliverable.rows[0].id,
        userId: lee.id,
        fileName: "lee-ioc-shortlist.txt",
        body: "Lee IOC shortlist pending.",
        status: "submitted",
        submittedDaysAgo: 0,
      });

      console.log(`  + Acme: ${client.cases.length} published cases.`);
      console.log(`  + Acme team: ${team.length} users with staged submissions.`);
      for (const member of team) {
        console.log(`      ${member.email} (${member.displayName})`);
      }
    }

    await query(
      `INSERT INTO tickets (organization_id, created_by, title, body, urgency, status)
       VALUES ($1, $2, $3, $4, $5, 'open')`,
      [
        org.rows[0].id,
        analyst.rows[0].id,
        client.ticketTitle,
        client.ticketBody,
        client.urgency,
      ],
    );

    console.log(`  ${index + 1}. ${client.email}  →  ${client.name}`);
  }

  await approveAccessForExistingWork();
}

async function runCli() {
  try {
    await seedDatabase();
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

const seedEntry = process.argv[1]?.replace(/\\/g, "/") ?? "";
const isSeedCli = seedEntry.endsWith("/db/seed.js") || seedEntry.endsWith("/db/seed.ts");
if (isSeedCli) {
  void runCli();
}
