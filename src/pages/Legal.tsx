import { Link } from "react-router";

type Policy = "privacy" | "terms";

const COPY: Record<
  Policy,
  { title: string; updated: string; sections: { heading: string; body: string[] }[] }
> = {
  privacy: {
    title: "Privacy Policy",
    updated: "Phase 2 draft — not legal advice",
    sections: [
      {
        heading: "This is a placeholder policy",
        body: [
          "Vidhyanth is in an early implementation phase. This page describes the data the application currently handles, but it has not been reviewed by legal counsel and must be replaced with an approved policy before production use.",
        ],
      },
      {
        heading: "What the application stores",
        body: [
          "Account records: your name, email address, account status, password hash (never the password itself) and sign-in timestamps.",
          "Tenant records: organizations, schools, branches, memberships, role assignments and invitations.",
          "Security records: audit events for sign-in, invitations, role changes, membership changes and password resets. Passwords, reset tokens and session secrets are never written to the audit log.",
          "Demo requests: school name, contact name, email, phone number and an optional message submitted through the public website form.",
        ],
      },
      {
        heading: "How it is used",
        body: [
          "Account and tenant data is used to operate the school workspace and enforce access boundaries. Audit data is used to investigate security-relevant events. Demo request data is used only to respond to that request.",
          "Vidhyanth does not sell personal data. No advertising or analytics trackers are included in this build.",
        ],
      },
      {
        heading: "Retention and deletion",
        body: [
          "Retention periods and account-deletion procedures are not finalised in this phase. A production policy must define them. Until then, ask your school administrator or the Vidhyanth team to remove data.",
        ],
      },
      {
        heading: "Your choices",
        body: [
          "You can update your display name, reset your password and revoke all sessions from Account & Security. Access to a school is controlled by that school's administrators.",
        ],
      },
      {
        heading: "Contact",
        body: [
          "Use the demo form on the Vidhyanth website to reach the team about privacy questions.",
        ],
      },
    ],
  },
  terms: {
    title: "Terms of Service",
    updated: "Phase 2 draft — not legal advice",
    sections: [
      {
        heading: "This is a placeholder agreement",
        body: [
          "This page is a placeholder for the Vidhyanth terms of service. It has not been reviewed by legal counsel and must be replaced before a commercial launch.",
        ],
      },
      {
        heading: "Accounts and access",
        body: [
          "Access to a school workspace requires an account and an active membership in that school or organization. You are responsible for keeping your password confidential and for activity performed through your account.",
          "School administrators control invitations, roles and membership status. Vidhyanth platform staff do not automatically receive access to school records.",
        ],
      },
      {
        heading: "Acceptable use",
        body: [
          "Do not attempt to access another school's data, probe authorization boundaries, disrupt the service, or use the platform to store unlawful content. Security-relevant denials are recorded.",
        ],
      },
      {
        heading: "Availability",
        body: [
          "The service is under active development. Features described on the marketing site may not yet be implemented. No uptime or performance commitment is made in this phase.",
        ],
      },
      {
        heading: "Changes",
        body: [
          "These terms will change as the product develops. Material changes should be communicated to school administrators before taking effect.",
        ],
      },
    ],
  },
};

export default function Legal({ policy }: { policy: Policy }) {
  const copy = COPY[policy];

  return (
    <div className="legal-page">
      <header className="legal-header">
        <div className="container">
          <Link className="wordmark" to="/" aria-label="Vidhyanth home">
            vidhyanth
            <span className="wordmark-dot" aria-hidden="true">
              .
            </span>
          </Link>
          <Link className="btn btn--secondary btn--sm" to="/">
            Back to website
          </Link>
        </div>
      </header>

      <main className="container">
        <article className="legal-doc">
          <p className="legal-kicker">Vidhyanth · Legal</p>
          <h1>{copy.title}</h1>
          <p className="legal-callout">{copy.updated}</p>

          {copy.sections.map((section) => (
            <section key={section.heading}>
              <h2>{section.heading}</h2>
              {section.body.map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </section>
          ))}

          <p className="legal-callout">
            Questions or a data request? Use the demo form on the{" "}
            <Link className="auth-link" to="/">
              Vidhyanth website
            </Link>{" "}
            and mention this page.
          </p>
        </article>
      </main>
    </div>
  );
}
