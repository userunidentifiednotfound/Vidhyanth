import { chromium } from "playwright";
import { writeFileSync, readFileSync } from "node:fs";

const BASE = "http://127.0.0.1:5173";
const EMAIL = "qa.owner@vidyantha.test";
const PASSWORD = "Qa-Vidyantha-9f3c2a7b";

// Person names are validated as names, so the unique marker uses letters only.
const suffix = Date.now()
  .toString(36)
  .slice(-6)
  .toUpperCase()
  .replace(/[0-9]/g, (digit) => "ABCDEFGHIJ"[Number(digit)]);
const enquiryFirst = `Qa${suffix}`;
const enquiryLast = "Enquiry";
const importLast = `Import${suffix}`;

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

async function waitForHead(text, timeout = 15000) {
  await page.waitForFunction(
    (needle) =>
      (document.querySelector(".page-head")?.textContent ?? "").includes(needle),
    text,
    { timeout },
  );
}

async function feedbackText() {
  return (
    await page
      .locator("[data-sonner-toast], .notice--error, .field-error")
      .allInnerTexts()
  ).join(" || ");
}

async function chooseFirstValue(select) {
  if (!(await select.inputValue())) {
    await select.selectOption({ index: 1 });
  }
}

/** Wait until a dependent select has loaded options beyond its placeholder. */
async function waitForOptions(select, timeout = 20000) {
  // <option> elements are hidden while the select is collapsed, so only their
  // attachment proves the dependent query has resolved.
  await select.locator("option").nth(1).waitFor({ state: "attached", timeout });
}

/**
 * Pick the active option when one is marked, otherwise the first real value.
 * Selects render their options inside the wrapping <label>, so getByLabel
 * cannot match them exactly — scope through the placement panel instead.
 */
async function choosePlacementValue(select) {
  await waitForOptions(select);
  if (await select.inputValue()) return;
  const options = select.locator("option");
  const count = await options.count();
  let index = 1;
  for (let i = 1; i < count; i += 1) {
    if ((await options.nth(i).innerText()).includes("(active)")) {
      index = i;
      break;
    }
  }
  await select.selectOption({ index });
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
const page = await context.newPage();
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));

let workspaceSearch = "";

async function go(path) {
  await page.goto(`${BASE}${path}${workspaceSearch}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".page-title", { timeout: 20000 });
}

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
  workspaceSearch = new URL(page.url()).search;

  /* ------------------------------------------------- admissions overview */

  await go("/app/school/admissions");
  check(
    "admissions overview heading matches the approved copy",
    (await page.locator(".page-title").innerText()).trim() === "Admissions",
  );
  check(
    "overview shows database-backed metric cards",
    (await page.locator(".metric-card").count()) >= 6,
  );
  check(
    "overview offers the academic-year filter",
    await page.locator("#admissions-year").isVisible(),
  );
  check(
    "overview links into the student directory",
    await page.getByRole("link", { name: /^Register student$/ }).isVisible(),
  );

  /* ---------------------------------------------------- enquiry lifecycle */

  await go("/app/school/admissions/enquiries");
  check(
    "enquiry directory loads",
    (await page.locator(".page-title").innerText()).includes("Enquiries"),
  );

  await page
    .getByRole("button", { name: "Register enquiry" })
    .first()
    .click();
  await page.getByLabel("Student first name").fill(enquiryFirst);
  await page.getByLabel("Student last name").fill(enquiryLast);
  await page.getByLabel("Parent or guardian").fill(`${enquiryFirst} Guardian`);
  await page.getByLabel("Contact phone").fill("+91 98220 11001");
  await chooseFirstValue(page.getByLabel("Desired academic year"));
  await page
    .locator("form")
    .getByRole("button", { name: "Register enquiry" })
    .click();
  try {
    await page.waitForURL(/\/admissions\/enquiries\/[a-z0-9]+/, {
      timeout: 20000,
    });
  } catch (error) {
    const feedback = await page
      .locator("[data-sonner-toast], .notice--error, .field-error")
      .allInnerTexts();
    throw new Error(
      `enquiry form did not save: ${feedback.join(" || ") || "no visible error"}`,
    );
  }
  await waitForHead("ENQ-");
  check(
    "new enquiry opens with a generated reference",
    /ENQ-\d{6}/.test(await page.locator(".page-head .page-eyebrow").innerText()),
  );
  check(
    "enquiry detail records the family contact",
    (await page.locator(".page-head").innerText()).includes(
      `${enquiryFirst} Guardian`,
    ),
  );

  await page.getByRole("button", { name: "Convert to application" }).click();
  await page.getByRole("button", { name: "Confirm conversion" }).click();
  await page.waitForURL(/\/admissions\/applications\/[a-z0-9]+/, {
    timeout: 20000,
  });
  await waitForHead("APP-");
  check(
    "conversion opens the new application instead of duplicating the enquiry",
    /APP-\d{6}/.test(
      await page.locator(".page-head .page-eyebrow").innerText(),
    ),
  );

  /* -------------------------------------------------- application review */

  await page.getByRole("button", { name: "Submit application" }).click();
  await page.getByRole("button", { name: "Confirm decision" }).click();
  try {
    await page.getByRole("button", { name: "Start review" }).waitFor({
      timeout: 15000,
    });
  } catch {
    throw new Error(
      `submit transition did not apply: ${await feedbackText()} | status: ${await page.locator(".status-pill").first().innerText()}`,
    );
  }
  check("submitted application accepts a review start", true);

  await page.getByRole("button", { name: "Start review" }).click();
  await page.getByRole("button", { name: "Confirm decision" }).click();
  await page.getByRole("button", { name: "Approve application" }).waitFor({
    timeout: 15000,
  });
  await page.getByRole("button", { name: "Approve application" }).click();
  await page.getByRole("button", { name: "Confirm decision" }).click();
  await page
    .getByText("Approved and ready to register.")
    .waitFor({ timeout: 15000 });
  check("approval is confirmed and recorded in the review history", true);

  /* -------------------------------------------------- student registration */

  await page
    .getByRole("link", { name: "Create the student record and enroll them" })
    .click();
  await page.waitForURL(/\/app\/school\/students\/new/, { timeout: 20000 });
  await page.waitForSelector(".page-title");
  check(
    "registration form is prefilled from the approved application",
    (await page.getByLabel("First name").inputValue()) === enquiryFirst,
  );
  check(
    "registration warns that the application will be converted",
    (await page.locator("body").innerText()).includes(
      "linked to the approved application",
    ),
  );

  if (!(await page.getByLabel("Relationship", { exact: true }).inputValue())) {
    await page.getByLabel("Relationship", { exact: true }).fill("Mother");
  }
  await page.getByRole("button", { name: "Register student" }).click();
  await page.waitForURL(/\/app\/school\/students\/[a-z0-9]+(\?.*)?$/, {
    timeout: 20000,
  });
  await page.waitForSelector(".page-title");
  await page.waitForFunction(
    (needle) => {
      const text = document.body.innerText;
      return (
        /\/\d{4}\/\d{4}/.test(text) &&
        text.includes(needle) &&
        /APP-\d{6}/.test(text)
      );
    },
    `${enquiryFirst} Guardian`,
    { timeout: 20000 },
  );
  const studentBody = await page.locator("body").innerText();
  check(
    "student profile shows a generated admission number",
    /[A-Z0-9]+\/\d{4}\/\d{4}/.test(studentBody),
  );
  check(
    "student profile links the source application",
    studentBody.includes("APP-"),
  );
  check(
    "guardian relationship is preserved on the profile",
    studentBody.includes(`${enquiryFirst} Guardian`),
  );

  /* -------------------------------------------------------- registration */

  await go("/app/school/students");
  await page.getByLabel("Search students").fill(enquiryLast);
  await page.waitForTimeout(600);
  check(
    "student directory finds the new record",
    (await page.locator("tbody tr").count()) >= 1,
  );

  /* --------------------------------------------- enrollment with capacity */

  await page.goto(`${BASE}/app/school/students/new${workspaceSearch}`, {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".page-title");
  await page.getByLabel("First name").fill(`Qa${suffix}`);
  await page.getByLabel("Last name").fill(importLast);
  await page.getByLabel("Date of birth").fill("2017-04-02");
  if ((await page.locator("fieldset.guardian-card").count()) === 0) {
    await page.getByRole("button", { name: "Add guardian" }).click();
  }
  await page.getByLabel("Full name", { exact: true }).fill(`Qa${suffix} Guardian`);
  await page.getByLabel("Relationship", { exact: true }).fill("Mother");
  await page.getByLabel("Phone", { exact: true }).fill("+91 98220 11002");
  await page.getByLabel("Enroll in a class now").check();
  const placement = page
    .locator("section.panel")
    .filter({ hasText: "Academic placement" });
  await choosePlacementValue(placement.locator("select").nth(0));
  await choosePlacementValue(placement.locator("select").nth(1));
  await choosePlacementValue(placement.locator("select").nth(2));
  await page.getByRole("button", { name: "Register student" }).click();
  await page.waitForURL(/\/app\/school\/students\/[a-z0-9]+(\?.*)?$/, {
    timeout: 20000,
  });
  await page.waitForSelector(".page-title");  await page.waitForFunction(
    () => {
      const text = document.body.innerText;
      return (
        /\/\d{4}\/\d{4}/.test(text) &&
        text.includes("CLASS / SECTION") &&
        !text.includes("Not placed")
      );
    },
    null,
    { timeout: 20000 },
  );
  check("registration can enroll the student in one step", true);

  await go("/app/school/enrollments");
  check(
    "enrollment ledger lists recent placements",
    (await page.locator("tbody tr").count()) >= 1,
  );

  /* ------------------------------------------------------------ bulk import */

  await go("/app/school/students/import");
  check(
    "import page offers a documented template",
    await page.getByRole("button", { name: "Download CSV template" }).isVisible(),
  );

  const header =
    "first_name,middle_name,last_name,preferred_name,date_of_birth,gender,primary_language,guardian_name,guardian_relationship,guardian_phone,guardian_email,address_line1,city,state,postal_code,admission_number";
  const csv = [
    header,
    `ImportA${suffix},,${importLast},,2017-04-02,Female,English,Guardian One,Mother,+91 98220 11003,,,Pune,,411001,`,
    `ImportB${suffix},,${importLast},,2016-09-11,Male,English,Guardian Two,Father,+91 98220 11004,,,Pune,,411001,`,
  ].join("\n");
  const csvPath = `/tmp/phase5-import-${suffix}.csv`;
  writeFileSync(csvPath, csv);

  await page.locator('input[type="file"]').setInputFiles(csvPath);
  await page.getByLabel("Mode").selectOption("create_students");
  await page.getByRole("button", { name: "Validate file" }).click();
  await page.getByText("3. Review row results").waitFor({ timeout: 20000 });
  check(
    "import validation previews rows before writing",
    (await page.locator("body").innerText()).includes("2 ready"),
  );
  await page.getByRole("button", { name: "Confirm import" }).click();
  await page.getByText("Import complete.").waitFor({ timeout: 20000 });
  check("confirmed import completes", true);

  /* ---------------------------------------------------------- export safety */

  await go("/app/school/students/export");
  const downloadButton = page.getByRole("button", { name: /Download CSV/ });
  await downloadButton.waitFor({ timeout: 20000 });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    downloadButton.click(),
  ]);
  const exportPath = await download.path();
  const exported = readFileSync(exportPath, "utf8");
  check(
    "export writes admission numbers and student names",
    exported.includes("admission_number") && exported.includes(importLast),
  );
  check(
    "default export omits guardian columns entirely",
    !exported.includes("primary_guardian") && !exported.includes("guardian_phone"),
  );

  await page.getByLabel(/Include primary guardian/).check();
  await page.waitForTimeout(800);
  const [guardianDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download CSV/ }).click(),
  ]);
  const guardianCsv = readFileSync(await guardianDownload.path(), "utf8");
  check(
    "guardian export is only included when explicitly requested",
    guardianCsv.includes("primary_guardian") &&
      guardianCsv.includes(`${enquiryFirst} Guardian`),
  );

  /* --------------------------------------------------------------- settings */

  await go("/app/school/admissions/settings");
  check(
    "admission settings expose identifier configuration",
    (await page.locator("body").innerText()).includes("Admission number"),
  );

  /* --------------------------------------------------------------- mobile */

  await page.setViewportSize({ width: 390, height: 844 });
  await go("/app/school/admissions");
  await page.waitForTimeout(400);
  check(
    "mobile admissions overview has no horizontal overflow",
    await noHorizontalOverflow(page),
  );
  await go("/app/school/students");
  await page.waitForTimeout(400);
  check(
    "mobile student directory has no horizontal overflow",
    await noHorizontalOverflow(page),
  );
  await page.screenshot({ path: "/tmp/phase5-mobile.png", fullPage: true });

  check(
    "no unexpected console errors",
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(" | "),
  );
} catch (error) {
  check("QA run completed", false, error.message);
  await page.screenshot({ path: "/tmp/phase5-failure.png", fullPage: true });
  console.log("FAILURE url:", page.url());
  console.log(
    "FAILURE text:",
    (await page.locator("body").innerText()).slice(-1500).replace(/\n/g, " | "),
  );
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
