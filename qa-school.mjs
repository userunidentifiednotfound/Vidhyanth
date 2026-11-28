import { chromium } from "playwright";

const BASE = "http://127.0.0.1:5173";
const EMAIL = "qa.owner@vidyantha.test";
const PASSWORD = "Qa-Vidyantha-9f3c2a7b";

const suffix = Date.now().toString(36).slice(-6).toUpperCase();
const startYear = 2400 + (Date.now() % 80);
const yearName = `QA ${startYear}–${startYear + 1}`;
const branchName = `QA Campus ${suffix}`;
const className = `QA Class ${suffix}`;
const subjectName = `QA Subject ${suffix}`;
const eventTitle = `QA Event ${suffix}`;
const gradeLabel = `Standard ${suffix}`;
const staffEmail = `qa.staff.${suffix.toLowerCase()}@vidhyanth.test`;

const results = [];
const consoleErrors = [];

function check(name, condition, extra = "") {
  results.push({ name, ok: Boolean(condition) });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
}

async function noHorizontalOverflow(page) {
  return await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
const page = await context.newPage();
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) =>
  consoleErrors.push(`pageerror: ${error.message}`),
);

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.locator("#login-email").fill(EMAIL);
  await page.locator("#login-password").fill(PASSWORD);
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  await page.waitForURL(/\/app\?/, { timeout: 20000 });
  await page.waitForSelector(".workspace-select", { timeout: 20000 });
  await page.selectOption(".workspace-select", {
    label: "Riverside Public School",
  });
  await page.waitForURL(/school=/, { timeout: 20000 });
  await page.waitForTimeout(500);
  const search = new URL(page.url()).search;

  const go = async (path) => {
    await page.goto(`${BASE}${path}${search}`, { waitUntil: "networkidle" });
    await page.waitForSelector(".page-title", { timeout: 20000 });
  };

  /* ------------------------------------------------------------- overview */
  await go("/app/school/overview");
  await page.waitForTimeout(600);
  check(
    "school overview renders its heading",
    (await page.locator(".page-title").innerText()).includes(
      "Your school. One organized workspace.",
    ),
  );
  const overviewText = await page.locator("body").innerText();
  check(
    "overview shows the setup checklist and honest counts",
    overviewText.includes("Setup checklist") &&
      overviewText.includes("Recent administrative activity"),
  );
  check("overview has no horizontal overflow", await noHorizontalOverflow(page));
  await page.screenshot({ path: "/tmp/phase4-overview.png", fullPage: true });

  /* -------------------------------------------------------------- profile */
  await go("/app/school/profile");
  await page.waitForSelector("#profile-name", { timeout: 20000 });
  const existingCode = await page.locator("#profile-code").inputValue();
  if (!existingCode) {
    await page.locator("#profile-code").fill(`QA-${suffix}`);
  }
  await page.locator("#profile-city").fill(`QA City ${suffix}`);
  await page.locator("#profile-addressLine1").fill("14 Verification Lane");
  await page.getByRole("button", { name: /Save changes/i }).click();
  await page.waitForSelector("text=School profile updated.", { timeout: 20000 });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#profile-city", { timeout: 20000 });
  check(
    "school profile saves and persists",
    (await page.locator("#profile-city").inputValue()) === `QA City ${suffix}`,
    await page.locator("#profile-code").inputValue(),
  );
  check("profile has no horizontal overflow", await noHorizontalOverflow(page));
  await page.screenshot({ path: "/tmp/phase4-profile.png", fullPage: true });

  /* ------------------------------------------------------------- branches */
  await go("/app/school/branches");
  await page.getByRole("button", { name: /^Add branch$/i }).click();
  await page.locator("#branch-name").fill(branchName);
  await page.locator("#branch-code").fill(`B${suffix}`);
  await page.locator("#branch-city").fill("Pune");
  await page.getByRole("button", { name: /^Create branch$/i }).click();
  await page.waitForSelector(`text=${branchName}`, { timeout: 20000 });
  check("branch is created and listed", true);

  await page
    .locator("tr", { hasText: branchName })
    .getByRole("link", { name: "Open" })
    .click();
  await page.waitForSelector(".page-title", { timeout: 20000 });
  await page.getByRole("button", { name: /^Deactivate branch$/i }).click();
  await page.getByRole("button", { name: /^Confirm deactivation$/i }).click();
  await page.waitForTimeout(900);
  check(
    "branch deactivation is confirmed and reflected",
    (await page.locator("body").innerText()).includes("suspended"),
  );

  /* ------------------------------------------------------- academic years */
  await go("/app/school/academic-years");
  await page.getByRole("button", { name: /^New academic year$/i }).click();
  await page.locator("#year-name").fill(yearName);
  await page.locator("#year-start").fill(`${startYear}-04-01`);
  await page.locator("#year-end").fill(`${startYear + 1}-03-31`);
  await page.getByRole("button", { name: /^Create academic year$/i }).click();
  await page.waitForSelector(`text=${yearName}`, { timeout: 20000 });

  const yearCard = page.locator(".year-card").filter({ hasText: yearName }).first();
  await yearCard.getByRole("button", { name: /^Make active$/i }).click();
  const confirmSwitch = page.getByRole("button", { name: /^Confirm switch$/i });
  const needsConfirm = await confirmSwitch
    .waitFor({ state: "visible", timeout: 1200 })
    .then(() => true)
    .catch(() => false);
  if (needsConfirm) {
    await confirmSwitch.click();
  }
  await page.waitForTimeout(900);
  check(
    "academic year is activated",
    (await yearCard.innerText()).includes("Active year"),
  );

  await yearCard
    .getByRole("button", { name: /^Add (term|semester|trimester)$/i })
    .click();
  await yearCard.locator("#term-name").fill("Term 1");
  await yearCard.locator("#term-start").fill(`${startYear}-06-01`);
  await yearCard.locator("#term-end").fill(`${startYear}-09-30`);
  await yearCard
    .getByRole("button", { name: /^Save (term|semester|trimester)$/i })
    .click();
  await page.waitForTimeout(900);
  check(
    "term is created inside the active year",
    (await yearCard.innerText()).includes("Term 1"),
  );
  const termRow = yearCard.locator("tr", { hasText: "Term 1" });
  await termRow.getByRole("button", { name: /^Activate$/i }).click();
  const activated = await termRow
    .locator(".status-pill.active")
    .waitFor({ state: "visible", timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  check("term can be activated", activated, await termRow.innerText());
  await page.screenshot({ path: "/tmp/phase4-academic-years.png", fullPage: true });

  /* -------------------------------------------------------------- classes */
  await go("/app/school/classes");
  await page.getByRole("button", { name: /^Add class$/i }).click();
  const yearOptions = await page.locator("#class-year option").allInnerTexts();
  const yearLabel = yearOptions.find((text) => text.includes(yearName));
  if (yearLabel) {
    await page.selectOption("#class-year", { label: yearLabel });
  }
  await page.locator("#class-name").fill(className);
  await page.locator("#class-code").fill(`Q${suffix}`);
  await page.getByRole("button", { name: /^Create class$/i }).click();
  await page.waitForSelector(`text=${className}`, { timeout: 20000 });

  await page
    .locator("tr", { hasText: className })
    .getByRole("link", { name: "Open" })
    .click();
  await page.getByRole("button", { name: /^Add section$/i }).click();
  await page.waitForSelector("#section-name", { timeout: 20000 });
  await page.locator("#section-name").fill("A");
  await page.locator("#section-capacity").fill("30");
  await page.getByRole("button", { name: /^Add section$/i }).click();
  await page.waitForTimeout(900);
  check(
    "class and section are created",
    (await page.locator("body").innerText()).includes("30"),
  );
  await page.screenshot({ path: "/tmp/phase4-class.png", fullPage: true });

  /* ------------------------------------------------------------- subjects */
  await go("/app/school/subjects");
  await page.getByRole("button", { name: /^Add subject$/i }).click();
  await page.locator("#subject-name").fill(subjectName);
  await page.locator("#subject-code").fill(`S${suffix}`);
  await page
    .locator("label.chip", { hasText: className })
    .locator("input")
    .check();
  await page.getByRole("button", { name: /^Add subject$/i }).click();
  await page.waitForSelector(`text=${subjectName}`, { timeout: 20000 });
  check(
    "subject is created with a class mapping",
    (await page.locator("tr", { hasText: subjectName }).innerText()).includes(
      className,
    ),
  );
  await page.screenshot({ path: "/tmp/phase4-subjects.png", fullPage: true });

  /* ---------------------------------------------------------------- staff */
  await go("/app/school/staff");
  await page.getByRole("button", { name: /^Invite staff$/i }).click();
  await page.locator("#staff-invite-email").fill(staffEmail);
  await page
    .locator("label.chip", { hasText: "Faculty / Teacher" })
    .locator("input")
    .check();
  await page.getByRole("button", { name: /^Create invitation$/i }).click();
  await page.waitForSelector(".invite-link input", { timeout: 20000 });
  const inviteLink = await page.locator(".invite-link input").first().inputValue();
  check(
    "staff invitation returns a single-use acceptance link",
    inviteLink.includes("/accept-invitation?token="),
  );
  const inviteRow = page.locator("tr", { hasText: staffEmail });
  await inviteRow.getByRole("button", { name: /^Revoke$/i }).click();
  await page.waitForTimeout(1200);
  check(
    "revoked invitation disappears from the pending list",
    (await page.locator("tr", { hasText: staffEmail }).count()) === 0,
  );
  await page.screenshot({ path: "/tmp/phase4-staff.png", fullPage: true });

  /* ---------------------------------------------------------------- roles */
  await go("/app/school/roles");
  check(
    "roles page explains the central catalogue",
    (await page.locator("body").innerText()).includes(
      "Roles decide what is possible.",
    ),
  );

  /* ------------------------------------------------------------- calendar */
  await go("/app/school/calendar");
  await page.getByRole("button", { name: /^Add event$/i }).click();
  await page.locator("#event-title").fill(eventTitle);
  await page.selectOption("#event-category", "holiday");
  const today = new Date().toISOString().slice(0, 10);
  await page.locator("#event-start").fill(today);
  await page.locator("#event-end").fill(today);
  await page.getByRole("button", { name: /^Add event$/i }).click();
  await page.waitForSelector(`text=${eventTitle}`, { timeout: 20000 });
  check("calendar event is created", true);
  await page.screenshot({ path: "/tmp/phase4-calendar.png", fullPage: true });

  /* ------------------------------------------------------------- settings */
  await go("/app/school/settings");
  await page.waitForSelector("#settings-gradeNaming", { timeout: 20000 });
  await page.locator("#settings-gradeNaming").fill(gradeLabel);
  await page.getByRole("button", { name: /^Save settings$/i }).click();
  await page.waitForSelector("text=School settings saved.", { timeout: 20000 });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#settings-gradeNaming", { timeout: 20000 });
  check(
    "school settings save and persist",
    (await page.locator("#settings-gradeNaming").inputValue()) === gradeLabel,
  );
  await page.screenshot({ path: "/tmp/phase4-settings.png", fullPage: true });

  /* ---------------------------------------------------------- audit trail */
  await go("/app/school/audit-logs");
  await page.waitForTimeout(900);
  const auditText = await page.locator("body").innerText();
  check(
    "audit trail records profile and settings changes",
    auditText.includes("school.profile.updated") &&
      auditText.includes("school.settings.updated"),
  );
  check(
    "audit trail records academic configuration",
    auditText.includes("academic_year.created") &&
      auditText.includes("class.created"),
  );
  await page.screenshot({ path: "/tmp/phase4-audit.png", fullPage: true });

  /* --------------------------------------------------------------- mobile */
  await page.setViewportSize({ width: 390, height: 844 });
  await go("/app/school/overview");
  await page.waitForTimeout(500);
  check(
    "mobile school overview has no horizontal overflow",
    await noHorizontalOverflow(page),
  );
  await page.locator(".sidebar-toggle").click();
  check(
    "mobile school navigation opens",
    await page.locator(".app-sidebar.is-open").isVisible(),
  );
  check(
    "mobile navigation exposes school configuration",
    await page.getByRole("link", { name: /^School Profile$/i }).isVisible(),
  );
  await page.screenshot({ path: "/tmp/phase4-mobile.png", fullPage: true });

  check(
    "no unexpected console errors",
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(" | "),
  );
} catch (error) {
  check("QA run completed", false, error.message);
  await page.screenshot({ path: "/tmp/phase4-failure.png", fullPage: true });
} finally {
  const failed = results.filter((entry) => !entry.ok);
  console.log(
    `\n${results.length - failed.length}/${results.length} checks passed`,
  );
  if (failed.length > 0) {
    console.log("FAILED:", failed.map((entry) => entry.name).join(" | "));
  }
  await browser.close();
  process.exit(failed.length > 0 ? 1 : 0);
}
