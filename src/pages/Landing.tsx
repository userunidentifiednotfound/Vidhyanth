import { useAuth } from "@/hooks/use-auth";
import { api } from "@/convex/_generated/api";
import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

type FormStatus = {
  kind: "idle" | "pending" | "success" | "error" | "info";
  message: string;
};

const NAV_SECTIONS = ["platform", "features", "solutions", "about"];

function useLandingBehaviour() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState("");
  const headerRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  // Scroll reveals + staggered timing. The `js` class is added in main.tsx, so
  // content is never hidden unless the animation system actually initializes.
  useEffect(() => {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    document.querySelectorAll<HTMLElement>("[data-stagger]").forEach((group) => {
      group
        .querySelectorAll<HTMLElement>(".reveal")
        .forEach((element, index) => {
          element.style.setProperty(
            "--reveal-delay",
            `${Math.min(index * 70, 420)}ms`,
          );
        });
    });

    const revealElements = Array.from(
      document.querySelectorAll<HTMLElement>(".reveal, .rule-reveal"),
    );

    if (reduceMotion || !("IntersectionObserver" in window)) {
      revealElements.forEach((element) => element.classList.add("is-visible"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );

    revealElements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);

  // Sticky header state
  useEffect(() => {
    let queued = false;
    const sync = () => {
      setScrolled(window.scrollY > 10);
      queued = false;
    };
    sync();
    const onScroll = () => {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(sync);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Active section in the navigation
  useEffect(() => {
    const links = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(".nav-links a[href^='#']"),
    );
    const sections = NAV_SECTIONS.map((id) =>
      document.getElementById(id),
    ).filter((element): element is HTMLElement => Boolean(element));
    const hero = document.getElementById("top");
    if (hero) sections.push(hero);

    if (!("IntersectionObserver" in window) || sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const id = entry.target.id;
          setActiveSection(id === "top" ? "" : id);
        });
      },
      { rootMargin: "-42% 0px -52% 0px", threshold: 0 },
    );

    sections.forEach((section) => observer.observe(section));
    links.forEach((link) => link.setAttribute("aria-current", "false"));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const links = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(".nav-links a[href^='#']"),
    );
    links.forEach((link) => {
      const isActive =
        activeSection !== "" && link.getAttribute("href") === `#${activeSection}`;
      link.classList.toggle("is-active", isActive);
      if (isActive) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }, [activeSection]);

  // Mobile menu: Escape, outside click, resize, and focus return
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (
        headerRef.current &&
        event.target instanceof Node &&
        !headerRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const desktopQuery = window.matchMedia("(min-width: 881px)");
    const onDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) setMenuOpen(false);
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onClick);
    desktopQuery.addEventListener("change", onDesktop);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onClick);
      desktopQuery.removeEventListener("change", onDesktop);
    };
  }, [menuOpen]);

  return {
    menuOpen,
    setMenuOpen,
    scrolled,
    activeSection,
    headerRef,
    toggleRef,
  };
}

export default function Landing() {
  const { isAuthenticated, isLoading } = useAuth();
  const { menuOpen, setMenuOpen, scrolled, headerRef, toggleRef } =
    useLandingBehaviour();

  const submitDemoRequest = useMutation(api.demoRequests.submit);
  const [formStatus, setFormStatus] = useState<FormStatus>({
    kind: "idle",
    message: "",
  });
  const [submitting, setSubmitting] = useState(false);

  async function handleDemoSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = event.currentTarget;

    if (!form.checkValidity()) {
      setFormStatus({
        kind: "error",
        message: "Please complete the highlighted fields before continuing.",
      });
      form.reportValidity();
      return;
    }

    const data = new FormData(form);
    const payload = {
      schoolName: String(data.get("schoolName") ?? ""),
      contactName: String(data.get("contactName") ?? ""),
      email: String(data.get("email") ?? ""),
      phone: String(data.get("phone") ?? ""),
      message: String(data.get("message") ?? "").trim() || undefined,
    };

    setSubmitting(true);
    setFormStatus({ kind: "pending", message: "Sending your request…" });

    try {
      await submitDemoRequest(payload);
      form.reset();
      setFormStatus({
        kind: "success",
        message:
          "Your demo request was received. Thank you — the Vidhyanth team will be in touch.",
      });
    } catch (error) {
      const data = (error as { data?: { code?: string; message?: string } })
        ?.data;
      setFormStatus({
        kind: "error",
        message:
          data?.code === "RATE_LIMITED"
            ? "Too many requests from this email. Please try again later."
            : data?.message ||
              "Your request could not be sent. Please check your connection and try again.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const accountHref = isAuthenticated ? "/app" : "/login";
  const accountLabel = isLoading
    ? "Sign in"
    : isAuthenticated
      ? "Open workspace"
      : "Sign in";

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header
        className={`site-header${scrolled ? " is-scrolled" : ""}${
          menuOpen ? " menu-open" : ""
        }`}
        data-header=""
        ref={headerRef}
      >
        <div className="container nav-inner">
          <Link className="wordmark" to="/" aria-label="Vidhyanth home">
            vidhyanth
            <span className="wordmark-dot" aria-hidden="true">
              .
            </span>
          </Link>

          <nav className="nav-links" aria-label="Primary">
            <a href="#platform">Platform</a>
            <a href="#features">Features</a>
            <a href="#solutions">Solutions</a>
            <a href="#about">About</a>
          </nav>

          <div className="nav-end">
            <Link className="nav-signin" to={accountHref}>
              {accountLabel}
            </Link>
            <a className="btn btn--primary btn--sm nav-cta" href="#demo">
              Book a Demo{" "}
              <span className="arrow" aria-hidden="true">
                ↗
              </span>
            </a>
            <button
              className="menu-toggle"
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMenuOpen((open) => !open)}
              ref={toggleRef}
            >
              <span className="menu-toggle-box" aria-hidden="true">
                <span></span>
                <span></span>
              </span>
            </button>
          </div>
        </div>

        <div
          className="mobile-nav"
          id="mobile-nav"
          aria-hidden={!menuOpen}
          inert={!menuOpen}
        >
          <nav aria-label="Mobile">
            <a href="#platform" onClick={() => setMenuOpen(false)}>
              Platform
            </a>
            <a href="#features" onClick={() => setMenuOpen(false)}>
              Features
            </a>
            <a href="#solutions" onClick={() => setMenuOpen(false)}>
              Solutions
            </a>
            <a href="#about" onClick={() => setMenuOpen(false)}>
              About
            </a>
            <Link to={accountHref} onClick={() => setMenuOpen(false)}>
              {accountLabel}
            </Link>
            <a
              className="btn btn--primary mobile-nav-cta"
              href="#demo"
              onClick={() => setMenuOpen(false)}
            >
              Book a Demo{" "}
              <span className="arrow" aria-hidden="true">
                ↗
              </span>
            </a>
          </nav>
        </div>
      </header>

      <main id="main">
        <section className="hero" id="top" aria-labelledby="hero-title">
          <div className="container hero-inner">
            <div className="hero-copy" data-stagger="true">
              <p className="eyebrow reveal">
                <span className="eyebrow-dot" aria-hidden="true"></span>
                The school management platform
              </p>

              <h1 className="hero-title reveal" id="hero-title">
                <span className="hero-line">
                  A <span className="accent">better way</span>
                </span>
                <span className="hero-line">
                  to run <span className="mark">your school.</span>
                </span>
              </h1>

              <p className="hero-lead reveal">
                Admissions, academics, attendance, fees, and communication.
                Everything your school needs, connected in one simple platform.
              </p>

              <div className="actions reveal">
                <a className="btn btn--primary btn--lg" href="#platform">
                  Explore Vidhyanth{" "}
                  <span className="arrow" aria-hidden="true">
                    ↗
                  </span>
                </a>
                <a className="btn btn--secondary btn--lg" href="#demo">
                  Book a Demo
                </a>
              </div>
            </div>

            <div className="hero-foot reveal">
              <a className="scroll-cue" href="#why">
                Scroll to explore{" "}
                <span className="scroll-arrow" aria-hidden="true">
                  ↓
                </span>
              </a>
              <ul className="hero-capabilities" aria-label="Platform capabilities">
                <li>Admissions</li>
                <li>Attendance</li>
                <li>Academics</li>
                <li>Fees</li>
                <li>Communication</li>
              </ul>
            </div>
          </div>
        </section>

        <section
          className="section section--problem"
          id="why"
          aria-labelledby="why-title"
        >
          <div className="container">
            <p className="eyebrow reveal">The problem</p>
            <span className="rule-reveal" aria-hidden="true"></span>

            <h2 className="display" id="why-title" data-stagger="true">
              <span className="display-line reveal">Too many tools.</span>
              <span className="display-line reveal">Too much complexity.</span>
              <span className="display-line reveal">
                One <span className="accent--shift">simpler</span> solution.
              </span>
            </h2>

            <div className="problem-foot">
              <p className="lead reveal">
                Admissions live in one system, attendance in another, fees in a
                spreadsheet, and updates across three messaging apps. Vidhyanth
                brings the school day into one considered place, so your team
                can spend less time connecting the dots.
              </p>
              <p className="problem-aside reveal">
                <span className="clay-chip">Connected by design</span>
              </p>
            </div>
          </div>
        </section>

        <section
          className="section section--platform"
          id="platform"
          aria-labelledby="platform-title"
        >
          <div className="container">
            <p className="eyebrow reveal">One platform</p>
            <span className="rule-reveal" aria-hidden="true"></span>
            <h2 className="section-title reveal" id="platform-title">
              Everything works
              <br />
              <span className="accent accent--shift">better together.</span>
            </h2>
            <div className="platform-intro">
              <p className="lead reveal">
                Each part of your school speaks to the next. Records, schedules,
                payments, and messages stay in step, giving every role the same
                clear picture.
              </p>
            </div>
          </div>

          <div className="container" id="features">
            <h3 className="sr-only">Core capabilities</h3>
            <div className="feature-grid" data-stagger="true">
              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="8" r="3.2" />
                    <path d="M5.5 19.5c.6-3.4 3.2-5.3 6.5-5.3s5.9 1.9 6.5 5.3" />
                    <path d="M4 4.5h3M17 4.5h3" />
                  </svg>
                </span>
                <h4>Student Management</h4>
                <p>
                  One living record for every learner, from first enquiry to
                  final report.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M7 3.8h7l3 3V20H7z" />
                    <path d="M14 3.8V7h3" />
                    <path d="M12 10.5v5M9.5 13h5" />
                  </svg>
                </span>
                <h4>Admissions</h4>
                <p>
                  A clear path from enquiry to enrolment, with every document in
                  place.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="4" y="5.5" width="16" height="14" rx="3" />
                    <path d="M8 3.5v4M16 3.5v4M4 9.5h16" />
                    <path d="m9 14 2 2 4-4" />
                  </svg>
                </span>
                <h4>Attendance</h4>
                <p>
                  Daily attendance captured simply, with patterns visible early.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="4" y="4" width="16" height="16" rx="3" />
                    <path d="M4 9h16M9.5 9v11M14.5 9v11" />
                  </svg>
                </span>
                <h4>Timetables</h4>
                <p>
                  Build and adjust schedules without chasing a dozen
                  spreadsheets.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3.5" y="6" width="17" height="12.5" rx="3" />
                    <path d="M3.5 10h17" />
                    <path d="M16.5 14.5h1.5" />
                  </svg>
                </span>
                <h4>Fees and Finance</h4>
                <p>
                  Fee structures, collections, and dues gathered into one
                  organised view.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="5" y="4.5" width="14" height="16" rx="2.5" />
                    <path d="M9 4.5V3h6v1.5" />
                    <path d="m9 13 2 2 4-4.5" />
                  </svg>
                </span>
                <h4>Examinations</h4>
                <p>
                  Plan assessments and bring results together without the
                  paperwork.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M6 3.5h8l4 4v13H6z" />
                    <path d="M14 3.5v4h4" />
                    <path d="M9 12h6M9 15h4" />
                  </svg>
                </span>
                <h4>Report Cards</h4>
                <p>
                  Generate clear reports that teachers and families can
                  understand.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="9" cy="8" r="2.8" />
                    <path d="M3.8 19c.5-3 2.6-4.7 5.2-4.7s4.7 1.7 5.2 4.7" />
                    <path d="M15.5 5.5a2.8 2.8 0 0 1 0 5.4M17 14.6c1.8.5 3 2.1 3.4 4.4" />
                  </svg>
                </span>
                <h4>Faculty Management</h4>
                <p>
                  Staff records, responsibilities, and workload kept in one
                  place.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V16A2.5 2.5 0 0 1 4 13.5z" />
                    <path d="M8.5 9h7M8.5 12h4" />
                  </svg>
                </span>
                <h4>Parent Portal</h4>
                <p>
                  A calm, direct way for families to stay close to school life.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m3 9 9-4 9 4-9 4z" />
                    <path d="M7 11v4.5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V11" />
                    <path d="M21 9v5" />
                  </svg>
                </span>
                <h4>Student Portal</h4>
                <p>
                  Everything students need for the day, gathered in one place.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 10v4h3l8 4V6l-8 4z" />
                    <path d="M7 14l1.5 5h3L10 15.5" />
                    <path d="M18 9.5a4 4 0 0 1 0 5" />
                  </svg>
                </span>
                <h4>School Communication</h4>
                <p>
                  Announcements and updates that reach the right people,
                  clearly.
                </p>
              </article>

              <article className="feature-card reveal">
                <span className="icon-well" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 6.5C10.5 4.8 8.3 4 5.5 4H3v14h3.5c2.4 0 4.2.8 5.5 2.4" />
                    <path d="M12 6.5C13.5 4.8 15.7 4 18.5 4H21v14h-3.5c-2.4 0-4.2.8-5.5 2.4" />
                    <path d="M12 6.5v14" />
                  </svg>
                </span>
                <h4>Learning Management</h4>
                <p>
                  Bring lessons, resources, and activities into a single rhythm.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section
          className="section section--roles"
          id="solutions"
          aria-labelledby="roles-title"
        >
          <div className="container roles-grid">
            <div className="roles-intro">
              <p className="eyebrow reveal">Built for every role</p>
              <span className="rule-reveal" aria-hidden="true"></span>
              <h2 className="section-title reveal" id="roles-title">
                One school.
                <br />
                <span className="accent">Every role.</span>
              </h2>
              <p className="lead reveal">
                Vidhyanth meets each person in the school day where they are,
                with the access, context, and clarity their role needs.
              </p>
            </div>

            <ol className="role-list" data-stagger="true">
              <li className="role-row reveal">
                <span className="role-index" aria-hidden="true">
                  01
                </span>
                <h3 className="role-name">School Management</h3>
                <p className="role-copy">
                  A single view of admissions, academics, finance, and
                  communication, without stitching reports together.
                </p>
              </li>
              <li className="role-row reveal">
                <span className="role-index" aria-hidden="true">
                  02
                </span>
                <h3 className="role-name">Principal</h3>
                <p className="role-copy">
                  See how the school is moving, where attention is needed, and
                  what deserves your time.
                </p>
              </li>
              <li className="role-row reveal">
                <span className="role-index" aria-hidden="true">
                  03
                </span>
                <h3 className="role-name">Teachers</h3>
                <p className="role-copy">
                  Less admin between lessons. Attendance, marks, and updates in
                  a few quiet clicks.
                </p>
              </li>
              <li className="role-row reveal">
                <span className="role-index" aria-hidden="true">
                  04
                </span>
                <h3 className="role-name">Accountants</h3>
                <p className="role-copy">
                  Fee records, dues, and collections that reconcile without a
                  second spreadsheet.
                </p>
              </li>
              <li className="role-row reveal">
                <span className="role-index" aria-hidden="true">
                  05
                </span>
                <h3 className="role-name">Parents</h3>
                <p className="role-copy">
                  Clear updates, simple access, and fewer places to look for
                  answers.
                </p>
              </li>
              <li className="role-row reveal">
                <span className="role-index" aria-hidden="true">
                  06
                </span>
                <h3 className="role-name">Students</h3>
                <p className="role-copy">
                  Timetables, resources, and progress gathered into one familiar
                  place.
                </p>
              </li>
            </ol>
          </div>
        </section>

        <section
          className="section section--ink"
          id="approach"
          aria-labelledby="approach-title"
        >
          <div className="container">
            <p className="eyebrow eyebrow--on-dark reveal">Simple by design</p>
            <span className="rule-reveal" aria-hidden="true"></span>
            <div className="ink-head" data-stagger="true">
              <h2 className="section-title reveal" id="approach-title">
                Less administration.
                <br />
                <span className="accent">More education.</span>
              </h2>
              <p className="lead reveal">
                Give school teams a more organized way to manage daily
                operations, so they can focus on what matters most.
              </p>
            </div>

            <ul className="benefit-list" data-stagger="true">
              <li className="benefit reveal">
                <span className="benefit-mark" aria-hidden="true"></span>
                <h3>Connected school operations.</h3>
                <p>
                  Daily work moves between teams without retyping, forwarding,
                  or reconciling.
                </p>
              </li>
              <li className="benefit reveal">
                <span className="benefit-mark" aria-hidden="true"></span>
                <h3>Clear, role-based access.</h3>
                <p>
                  Each person sees the information their work needs, and nothing
                  that gets in the way.
                </p>
              </li>
              <li className="benefit reveal">
                <span className="benefit-mark" aria-hidden="true"></span>
                <h3>A simpler experience for school communities.</h3>
                <p>
                  One consistent place for staff, families, and students to find
                  what they need.
                </p>
              </li>
            </ul>
          </div>
        </section>

        <section
          className="section section--learning"
          id="about"
          aria-labelledby="learning-title"
        >
          <div className="container">
            <p className="eyebrow reveal">Beyond operations</p>
            <span className="rule-reveal" aria-hidden="true"></span>
            <div className="split-head" data-stagger="true">
              <h2 className="section-title reveal" id="learning-title">
                From school operations
                <br />
                to <span className="accent">everyday learning.</span>
              </h2>
              <p className="lead reveal">
                The same connected foundation that runs the school day is
                designed to support academic workflows and digital learning
                experiences, including Tamil and English early-learning
                activities where implemented.
              </p>
            </div>

            <div className="learning-grid" data-stagger="true">
              <article className="learning-block reveal">
                <p className="block-label">
                  Language <span aria-hidden="true">·</span> Early learning
                </p>
                <h3>Explore letters and sounds.</h3>
                <p>
                  Activities designed to help young learners connect letters,
                  sounds, and words in Tamil and English.
                </p>
              </article>
              <article className="learning-block reveal">
                <p className="block-label">
                  Discovery <span aria-hidden="true">·</span> Early learning
                </p>
                <h3>Discover shapes and colors.</h3>
                <p>
                  Simple, visual experiences that invite children to notice,
                  name, and explore the world around them.
                </p>
              </article>
              <article className="learning-block reveal">
                <p className="block-label">
                  Practice <span aria-hidden="true">·</span> Interactive
                </p>
                <h3>Practise through interactive activities.</h3>
                <p>
                  Short, guided exercises that turn everyday practice into
                  something children can enjoy.
                </p>
              </article>
            </div>

            <p className="fineprint reveal">
              Learning experiences are being shaped with schools. Availability
              varies by implementation.
            </p>
          </div>
        </section>

        <section
          className="section section--cta"
          id="get-started"
          aria-labelledby="cta-title"
        >
          <div className="container">
            <div className="cta-panel reveal">
              <p className="eyebrow">Start here</p>
              <h2 className="cta-title" id="cta-title">
                Your school.
                <br />
                <span className="accent">One smarter system.</span>
              </h2>
              <p className="lead">
                See how Vidhyanth can simplify the way your school works.
              </p>
              <div className="actions">
                <a className="btn btn--primary btn--lg" href="#demo">
                  Book a Demo{" "}
                  <span className="arrow" aria-hidden="true">
                    ↗
                  </span>
                </a>
                <a className="link-arrow" href="#features">
                  Explore Features <span aria-hidden="true">↓</span>
                </a>
              </div>
            </div>
          </div>
        </section>

        <section
          className="section section--demo"
          id="demo"
          aria-labelledby="demo-title"
        >
          <div className="container demo-grid">
            <div className="demo-intro">
              <p className="eyebrow reveal">Book a demo</p>
              <span className="rule-reveal" aria-hidden="true"></span>
              <h2 className="section-title reveal" id="demo-title">
                Let’s look at your school’s day.
              </h2>
              <p className="lead reveal">
                Share a few details and we’ll walk through how Vidhyanth could
                bring admissions, academics, and communication together.
              </p>
              <p className="fineprint reveal">
                Your details are stored securely so the Vidhyanth team can
                follow up. This form is not for student or account data.
              </p>
            </div>

            <div className="form-card reveal">
              <form className="demo-form" onSubmit={handleDemoSubmit} noValidate>
                <div className="field">
                  <label htmlFor="school-name">
                    School name{" "}
                    <span className="required" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="school-name"
                    name="schoolName"
                    type="text"
                    autoComplete="organization"
                    placeholder="e.g. Riverside Public School"
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="contact-name">
                    Contact person{" "}
                    <span className="required" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="contact-name"
                    name="contactName"
                    type="text"
                    autoComplete="name"
                    placeholder="Your full name"
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="contact-email">
                    Email{" "}
                    <span className="required" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="contact-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@school.edu"
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="contact-phone">
                    Phone number{" "}
                    <span className="required" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="contact-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    inputMode="tel"
                    placeholder="+91 98765 43210"
                    pattern="[0-9\s+\-]{7,20}"
                    title="Use 7 to 20 digits, spaces, or the symbols + and -"
                    required
                  />
                </div>

                <div className="field field--full">
                  <label htmlFor="contact-message">
                    Message <span className="optional">(optional)</span>
                  </label>
                  <textarea
                    id="contact-message"
                    name="message"
                    rows={3}
                    maxLength={2000}
                    placeholder="What would you like to walk through?"
                  ></textarea>
                </div>

                <p className="form-note">
                  Fields marked <span aria-hidden="true">*</span> are required.
                </p>

                <button
                  className="btn btn--primary btn--block"
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting}
                >
                  <span className="btn-label">
                    {submitting ? "Sending" : "Request a Demo"}
                  </span>
                  <span className="btn-arrow" aria-hidden="true">
                    ↗
                  </span>
                </button>

                <div
                  className={`form-status${
                    formStatus.kind !== "idle"
                      ? ` is-${formStatus.kind}`
                      : ""
                  }`}
                  role="status"
                  aria-live="polite"
                  hidden={formStatus.kind === "idle"}
                >
                  {formStatus.message}
                </div>

                <p className="form-footnote">
                  We only use these details to respond to your demo request.
                  You can ask us to remove them at any time.
                </p>
              </form>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container">
          <div className="footer-top">
            <div className="footer-brand">
              <Link className="wordmark" to="/" aria-label="Vidhyanth home">
                vidhyanth
                <span className="wordmark-dot" aria-hidden="true">
                  .
                </span>
              </Link>
              <p>
                A connected school management platform for admissions,
                academics, operations, and family communication.
              </p>
            </div>

            <nav className="footer-col" aria-label="Footer platform links">
              <h3>Platform</h3>
              <ul>
                <li>
                  <a href="#platform">Overview</a>
                </li>
                <li>
                  <a href="#features">Features</a>
                </li>
                <li>
                  <a href="#solutions">Solutions</a>
                </li>
                <li>
                  <a href="#about">Learning</a>
                </li>
              </ul>
            </nav>

            <nav className="footer-col" aria-label="Footer company links">
              <h3>Company</h3>
              <ul>
                <li>
                  <a href="#demo">Contact</a>
                </li>
                <li>
                  <Link to="/privacy">Privacy Policy</Link>
                </li>
                <li>
                  <Link to="/terms">Terms of Service</Link>
                </li>
                <li>
                  <Link to="/login">School sign in</Link>
                </li>
              </ul>
            </nav>
          </div>

          <div className="footer-bottom">
            <p>© {new Date().getFullYear()} Vidhyanth. All rights reserved.</p>
            <p className="footer-note">Made for the everyday work of schools.</p>
          </div>
        </div>
      </footer>
    </>
  );
}
