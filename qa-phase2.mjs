import { chromium } from "playwright";

const BASE = "http://127.0.0.1:5173";
// Unique per run so invitation acceptance stays repeatable: an invited email
// that already has an account changes the acceptance page's behaviour.
const teacherEmail = `qa.teacher.${Date.now().toString(36)}@vidhyanth.test`;
const results = [];
const consoleErrors = [];

// The invalid-credentials check below intentionally makes auth:signIn fail;
// Convex logs that expected server error to the console. Only that exact
// negative-path error is ignored — everything else still fails the run.
const expectedConsoleError = /CONVEX A\(auth:signIn\)[\s\S]*UNAUTHENTICATED/;

function check(name, condition, extra = "") {
  results.push({ name, ok: Boolean(condition), extra });
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
}

async function newPage(browser, viewport = { width: 1440, height: 960 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (expectedConsoleError.test(text)) return;
    consoleErrors.push(text);
  });
  page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
  return { context, page };
}

async function noHorizontalOverflow(page) {
  return await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
}

const browser = await chromium.launch();

try {
  /* ---------------------------------------------------------------- landing */
  {
    const { context, page } = await newPage(browser);
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    check("landing hero renders", await page.getByRole("heading", { level: 1 }).isVisible());
    check(
      "landing sign-in link present",
      (await page.locator(".nav-signin").innerText()).trim().length > 0,
    );
    check("landing has no horizontal overflow", await noHorizontalOverflow(page));
    await page.screenshot({ path: "/tmp/vidhyanth-landing.png", fullPage: false });

    // Demo form writes to Convex.
    await page.locator("#demo").scrollIntoViewIfNeeded();
    await page.locator("#school-name").fill("QA Riverside School");
    await page.locator("#contact-name").fill("QA Contact");
    await page.locator("#contact-email").fill("qa.demo@vidhyanth.test");
    await page.locator("#contact-phone").fill("+91 98765 43210");
    await page.locator("#contact-message").fill("Playwright verification request.");
    await page.getByRole("button", { name: /Request a Demo/i }).click();
    await page.waitForSelector(".form-status.is-success", { timeout: 15000 });
    check(
      "demo form reports a real successful submission",
      (await page.locator(".form-status").innerText()).includes("received"),
    );

    // Mobile menu + overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.locator(".menu-toggle").click();
    await page.waitForTimeout(600);
    const mobileNavVisible = await page.locator("#mobile-nav").isVisible();
    check("mobile navigation opens", mobileNavVisible);
    check("mobile landing has no horizontal overflow", await noHorizontalOverflow(page));
    await page.screenshot({ path: "/tmp/vidhyanth-landing-mobile.png" });

    await page.setViewportSize({ width: 320, height: 720 });
    await page.waitForTimeout(250);
    check("320px landing has no horizontal overflow", await noHorizontalOverflow(page));
    await context.close();
  }

  /* ------------------------------------------------------------- protection */
  {
    const { context, page } = await newPage(browser);
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    await page
      .waitForURL(/\/login\?returnTo=/, { timeout: 15000 })
      .catch(() => {});
    check(
      "protected route redirects to login with returnTo",
      page.url().includes("/login?returnTo=") && page.url().includes("%2Fapp"),
      page.url(),
    );
    await context.close();
  }

  /* ------------------------------------------------------------------ login */
  let ownerContext;
  {
    const { context, page } = await newPage(browser);
    await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
    await page.locator("#login-email").fill("qa.owner@vidyantha.test");
    await page.locator("#login-password").fill("wrong-password-1");
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await page.waitForSelector(".auth-error", { timeout: 15000 });
    const errorText = await page.locator(".auth-error").innerText();
    check(
      "invalid credentials show a generic error",
      errorText.includes("Email or password is incorrect"),
      errorText,
    );

    await page.locator("#login-password").fill("Qa-Vidyantha-9f3c2a7b");
    await page.getByRole("button", { name: /^Sign in$/ }).click();
    await page.waitForURL(/\/app\?/, { timeout: 20000 });
    await page.waitForSelector(".page-title", { timeout: 20000 });
    check(
      "valid credentials reach the protected app",
      page.url().includes("/app?"),
      page.url(),
    );
    check(
      "overview shows the signed-in identity",
      (await page.locator(".app-user-name").innerText()).trim().length > 0 &&
        (await page.locator(".app-user-email").innerText()).includes("@"),
    );
    check(
      "overview shows the school owner role",
      (await page.locator("body").innerText()).includes("School Owner"),
    );
    await page.screenshot({ path: "/tmp/vidhyanth-app-overview.png" });

    // URL tampering with a foreign organization does not leak data.
    await page.goto(`${BASE}/app?org=ks0000000000000000000000000000`, {
      waitUntil: "networkidle",
    });
    await page.waitForTimeout(600);
    check(
      "tampered organization parameter is denied",
      page.url().includes("/app/access-denied") &&
        !(await page.locator("body").innerText()).includes("Riverside"),
      page.url(),
    );

    // Back to the valid workspace.
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    await page.waitForURL(/\/app\?org=/, { timeout: 15000 });
    await page.waitForSelector(".page-title", { timeout: 15000 });

    // Account page.
    await page.getByRole("link", { name: /Account & Security/i }).first().click();
    await page.waitForSelector("text=Your account.", { timeout: 15000 });
    check(
      "account page shows profile and security",
      (await page.locator("body").innerText()).includes("Sign out everywhere"),
    );
    await page.screenshot({ path: "/tmp/vidhyanth-account.png" });

    // Switch from the organization view into the school view.
    await page.selectOption(".workspace-select", {
      label: "Riverside Public School",
    });
    await page.waitForURL(/school=/, { timeout: 15000 });
    await page.waitForTimeout(500);

    // School workspace + invitation (Phase 4 staff directory).
    await page.getByRole("link", { name: /^Staff$/i }).first().click();
    await page.waitForSelector("text=The people who run", { timeout: 15000 });
    await page.getByRole("button", { name: /^Invite staff$/i }).click();
    await page.waitForSelector("text=Invite a staff member", { timeout: 15000 });
    check(
      "owner sees member administration",
      (await page.locator("body").innerText())
        .toLowerCase()
        .includes("active members"),
    );

    await page.locator("#staff-invite-email").fill(teacherEmail);
    await page
      .locator("label.chip", { hasText: "Faculty / Teacher" })
      .locator("input")
      .check();
    await page.getByRole("button", { name: /Create invitation/i }).click();
    await page.waitForSelector(".invite-link input", { timeout: 20000 });
    const inviteLink = await page.locator(".invite-link input").inputValue();
    check("invitation link is returned when email delivery is unavailable", inviteLink.includes("/accept-invitation?token="));
    await page.screenshot({ path: "/tmp/vidhyanth-school-workspace.png" });

    // Mobile shell.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    check("mobile app has no horizontal overflow", await noHorizontalOverflow(page));
    await page.locator(".sidebar-toggle").click();
    check("mobile sidebar opens", await page.locator(".app-sidebar.is-open").isVisible());
    await page.screenshot({ path: "/tmp/vidhyanth-app-mobile.png" });

    ownerContext = context;
    globalThis.__inviteLink = inviteLink;
  }

  /* ------------------------------------------------ invitation acceptance */
  {
    const { context, page } = await newPage(browser);
    await page.goto(globalThis.__inviteLink, { waitUntil: "networkidle" });
    await page.waitForSelector("text=You’re invited", { timeout: 15000 });
    check(
      "invitation preview masks the invited email",
      !(await page.locator("body").innerText()).includes(teacherEmail),
    );

    await page.locator("#invite-name").fill("QA Teacher");
    await page.locator("#invite-email").fill(teacherEmail);
    await page.locator("#invite-password").fill("Qa-Teacher-5b7d1e");
    await page.getByRole("button", { name: /Create account and accept/i }).click();
    await page.waitForURL(/\/app\?/, { timeout: 25000 });
    await page.waitForSelector(".page-title", { timeout: 20000 });
    check(
      "invited teacher lands in the school workspace",
      (await page.locator("body").innerText()).includes("Faculty / Teacher"),
    );
    check(
      "teacher does not receive admin navigation content",
      !(await page.locator("body").innerText()).includes("Invite a staff member"),
    );

    await page.goto(`${BASE}/app/school`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const teacherPanels = await page.locator(".panel-title").allInnerTexts();
    check(
      "teacher cannot see members or invitations",
      (await page.locator("#invite-email").count()) === 0 &&
        !teacherPanels.includes("Members") &&
        !teacherPanels.includes("Invitations"),
      teacherPanels.join(" | "),
    );

    // Reusing the invitation fails.
    await page.goto(globalThis.__inviteLink, { waitUntil: "networkidle" });
    await page.waitForSelector("text=no longer valid", { timeout: 15000 });
    check("accepted invitation cannot be reused", true);

    await context.close();
  }

  /* -------------------------------------------------------------- sign out */
  {
    const page = await ownerContext.newPage();
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    await page.waitForSelector(".page-title", { timeout: 15000 });
    await page.locator(".account-menu summary").click();
    await page
      .locator(".account-menu-panel")
      .getByRole("button", { name: "Sign out" })
      .click();
    await page.waitForURL(/\/login/, { timeout: 15000 });
    await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    check(
      "signed-out session no longer reaches the app",
      page.url().includes("/login"),
      page.url(),
    );
    await ownerContext.close();
  }

  /* --------------------------------------------------------------- console */
  check(
    "no browser console or page errors",
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(" | "),
  );
} finally {
  await browser.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log("Failures:");
  for (const failure of failed) {
    console.log(` - ${failure.name}${failure.extra ? `: ${failure.extra}` : ""}`);
  }
  process.exit(1);
}
