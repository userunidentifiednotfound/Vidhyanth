import { chromium } from "playwright";

const BASE = process.env.QA_BASE_URL ?? "http://localhost:5173";
// Credentials are never committed: export them before running the harness.
const EMAIL = process.env.QA_PLATFORM_EMAIL;
const PASSWORD = process.env.QA_PLATFORM_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error(
    "Set QA_PLATFORM_EMAIL and QA_PLATFORM_PASSWORD to a platform Super Admin account before running.",
  );
  process.exit(1);
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

try {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.getByLabel(/email/i).first().fill(EMAIL);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page
    .getByRole("button", { name: /sign in|log in|continue/i })
    .first()
    .click();

  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 20000,
  });
  check("signs in with the operator credentials", true, page.url());

  // A platform-only account is routed straight into the control plane.
  await page.waitForURL((url) => url.pathname.startsWith("/app/platform"), {
    timeout: 20000,
  });
  check("lands in the platform console", true, page.url());

  await page.goto(`${BASE}/app/platform/overview`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("heading", { name: /platform overview/i }).waitFor({
    timeout: 20000,
  });
  check("platform overview renders for a Super Admin", true);

  const bodyText = await page.locator("body").innerText();
  check(
    "console shell shows platform navigation",
    bodyText.includes("Organizations") && bodyText.includes("Audit Logs"),
  );
  check(
    "no fabricated subscription revenue is shown",
    !/\$|₹/.test(bodyText) || bodyText.includes("billing not live"),
  );

  for (const [path, heading] of [
    ["/app/platform/organizations", /customer organizations/i],
    ["/app/platform/schools", /^schools$/i],
    ["/app/platform/users", /^accounts$/i],
    ["/app/platform/leads", /sales pipeline/i],
    ["/app/platform/audit-logs", /security audit trail/i],
    ["/app/platform/health", /operational status/i],
    ["/app/platform/roles", /platform staff/i],
    ["/app/platform/settings", /configuration/i],
    ["/app/platform/subscriptions", /platform subscriptions/i],
    ["/app/platform/support", /support queue/i],
  ]) {
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
    try {
      await page.getByRole("heading", { name: heading }).first().waitFor({
        timeout: 15000,
      });
      check(`renders ${path}`, true);
    } catch {
      check(`renders ${path}`, false);
    }
  }

  // Detail routes must fail visibly, never hang on a loading spinner.
  await page.goto(`${BASE}/app/platform/organizations/not-a-real-id`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(2500);
  const detailText = await page.locator("body").innerText();
  check(
    "invalid organization detail shows an error state, not an endless loader",
    !detailText.includes("Loading organization…") &&
      detailText.trim().length > 0,
  );

  // Real write path: persist a platform setting and read it back.
  await page.goto(`${BASE}/app/platform/settings`, {
    waitUntil: "networkidle",
  });
  const timezone = page.locator("#platform\\.default_timezone");
  await timezone.fill("Asia/Kolkata");
  await page
    .locator("#platform\\.default_timezone")
    .locator("xpath=..")
    .getByRole("button", { name: /save/i })
    .click();
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: "networkidle" });
  check(
    "platform settings persist to the backend",
    (await timezone.inputValue()) === "Asia/Kolkata",
  );

  // A signed-out visitor must never reach the console.
  const anonymous = await browser.newPage();
  await anonymous.goto(`${BASE}/app/platform/overview`, {
    waitUntil: "networkidle",
  });
  check(
    "signed-out visitors are redirected to login with a return path",
    anonymous.url().includes("/login") &&
      anonymous.url().includes("returnTo"),
    anonymous.url(),
  );
  await anonymous.close();

  check(
    "no console errors during the walkthrough",
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(" | "),
  );
} finally {
  await page.screenshot({ path: "qa-platform.png", fullPage: true }).catch(() => {});
  await browser.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;
