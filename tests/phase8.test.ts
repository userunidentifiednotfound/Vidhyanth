import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../src/convex/schema";
import { api } from "../src/convex/_generated/api";
import { Id } from "../src/convex/_generated/dataModel";
import { csvCell, toCsv } from "../src/lib/csv";

const modules = import.meta.glob([
  "../src/convex/**/*.ts",
  "../src/convex/**/*.js",
]);

type Tester = ReturnType<typeof convexTest>;
type Identity = ReturnType<Tester["withIdentity"]>;

const DAY = 24 * 60 * 60 * 1000;
const YEAR_START = Date.UTC(2026, 3, 1);
const YEAR_END = Date.UTC(2027, 2, 31);
const TUITION_MINOR = 500_000; // 5,000.00
const EXAM_MINOR = 50_000; // 500.00
const GROSS_MINOR = TUITION_MINOR + EXAM_MINOR;

interface Tenant {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branchId: Id<"branches">;
}

interface Setup {
  t: Tester;
  ownerId: Id<"users">;
  owner: Identity;
  tenant: Tenant;
  yearId: Id<"academicYears">;
  classId: Id<"classes">;
  sectionId: Id<"sections">;
  studentId: Id<"students">;
  otherStudentId: Id<"students">;
  tuitionId: Id<"feeComponents">;
  examId: Id<"feeComponents">;
}

async function makeUser(t: Tester, email: string, name = "Finance Person") {
  return await t.run(async (ctx) =>
    ctx.db.insert("users", {
      name,
      email,
      status: "active",
      emailVerificationTime: Date.now(),
      updatedAt: Date.now(),
    }),
  );
}

async function provision(t: Tester, ownerId: Id<"users">, label = "Alpha") {
  const owner = t.withIdentity({ subject: ownerId });
  return await owner.mutation(api.organizations.createOrganization, {
    organizationName: `${label} Education Trust`,
    schoolName: `${label} Public School`,
    branchName: "Main Campus",
  });
}

async function addSchoolMembership(
  t: Tester,
  input: {
    userId: Id<"users">;
    organizationId: Id<"organizations">;
    schoolId: Id<"schools">;
    roleKey: string;
  },
) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const membershipId = await ctx.db.insert("memberships", {
      userId: input.userId,
      scope: "school",
      organizationId: input.organizationId,
      schoolId: input.schoolId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const role = await ctx.db
      .query("roles")
      .withIndex("by_key", (q) => q.eq("key", input.roleKey))
      .unique();
    if (!role) throw new Error(`missing role ${input.roleKey}`);
    await ctx.db.insert("membershipRoles", {
      membershipId,
      roleId: role._id,
      roleKey: input.roleKey,
      organizationId: input.organizationId,
      schoolId: input.schoolId,
      assignedAt: now,
    });
    return membershipId;
  });
}

async function createComponent(
  owner: Identity,
  tenant: Tenant,
  input: { name: string; code: string; amountMinor: number },
) {
  const result = await owner.mutation(api.finance.createFeeComponent, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: input.name,
    code: input.code,
    category: "Academic",
    frequency: "annual",
    defaultAmountMinor: input.amountMinor,
  });
  return result.componentId;
}

async function registerStudent(
  owner: Identity,
  tenant: Tenant,
  first: string,
  last: string,
) {
  const result = await owner.mutation(api.students.registerStudent, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    firstName: first,
    lastName: last,
    dateOfBirth: Date.UTC(2016, 5, 14),
    guardians: [
      {
        fullName: `${first} Guardian`,
        relationship: "Mother",
        phone: "+91 98765 43210",
        email: `${first.toLowerCase()}.guardian@finance.test`,
        isPrimary: true,
        isEmergency: true,
        isAuthorizedPickup: true,
      },
    ],
    clientRequestId: `finance-${first}-${last}-${Math.random()}`,
  });
  return result.studentId;
}

async function setupSchool(t: Tester, label = "Alpha"): Promise<Setup> {
  const ownerId = await makeUser(
    t,
    `owner-${label.toLowerCase()}@finance.test`,
    `${label} Owner`,
  );
  const tenant = await provision(t, ownerId, label);
  const owner = t.withIdentity({ subject: ownerId });

  const year = await owner.mutation(api.academics.createAcademicYear, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    name: "2026–2027",
    startDate: YEAR_START,
    endDate: YEAR_END,
  });
  await owner.mutation(api.academics.activateAcademicYear, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    academicYearId: year.academicYearId,
  });
  const cls = await owner.mutation(api.academics.createClass, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    academicYearId: year.academicYearId,
    branchId: tenant.branchId,
    name: "Grade 5",
    code: "G5",
    displayOrder: 5,
  });
  const section = await owner.mutation(api.academics.createSection, {
    organizationId: tenant.organizationId,
    schoolId: tenant.schoolId,
    classId: cls.classId,
    name: "A",
    capacity: 40,
    classTeacherMembershipId: null,
  });

  const studentId = await registerStudent(owner, tenant, "Aarav", "Sharma");
  const otherStudentId = await registerStudent(owner, tenant, "Isha", "Patel");
  for (const id of [studentId, otherStudentId]) {
    await owner.mutation(api.enrollments.createEnrollment, {
      organizationId: tenant.organizationId,
      schoolId: tenant.schoolId,
      studentId: id,
      academicYearId: year.academicYearId,
      classId: cls.classId,
      sectionId: section.sectionId,
      enrollmentType: "new",
    });
  }

  const tuitionId = await createComponent(owner, tenant, {
    name: "Tuition fee",
    code: "TUIT",
    amountMinor: TUITION_MINOR,
  });
  const examId = await createComponent(owner, tenant, {
    name: "Examination fee",
    code: "EXAM",
    amountMinor: EXAM_MINOR,
  });

  return {
    t,
    ownerId,
    owner,
    tenant,
    yearId: year.academicYearId,
    classId: cls.classId,
    sectionId: section.sectionId,
    studentId,
    otherStudentId,
    tuitionId,
    examId,
  };
}

async function boot(label = "Alpha"): Promise<Setup> {
  return await setupSchool(convexTest(schema, modules), label);
}

async function makeStructure(
  setup: Setup,
  overrides: Record<string, unknown> = {},
) {
  return await setup.owner.mutation(api.finance.createFeeStructure, {
    organizationId: setup.tenant.organizationId,
    schoolId: setup.tenant.schoolId,
    academicYearId: setup.yearId,
    classId: setup.classId,
    name: "Grade 5 annual fees",
    components: [
      { feeComponentId: setup.tuitionId, amountMinor: TUITION_MINOR },
      { feeComponentId: setup.examId, amountMinor: EXAM_MINOR },
    ],
    ...overrides,
  });
}

async function generate(
  setup: Setup,
  feeStructureId: Id<"feeStructures">,
  overrides: Record<string, unknown> = {},
) {
  return await setup.owner.mutation(api.finance.generateInvoices, {
    organizationId: setup.tenant.organizationId,
    schoolId: setup.tenant.schoolId,
    feeStructureId,
    academicYearId: setup.yearId,
    issue: true,
    ...overrides,
  });
}

async function firstInvoice(
  setup: Setup,
  feeStructureId: Id<"feeStructures">,
) {
  const result = await generate(setup, feeStructureId, {
    studentId: setup.studentId,
  });
  return result.invoiceIds[0];
}

function paymentArgs(
  setup: Setup,
  invoiceId: Id<"invoices">,
  overrides: Record<string, unknown> = {},
) {
  return {
    organizationId: setup.tenant.organizationId,
    schoolId: setup.tenant.schoolId,
    invoiceId,
    amountMinor: GROSS_MINOR,
    method: "cash",
    paymentDate: Date.UTC(2026, 4, 10),
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Fee components and structures                                              */
/* -------------------------------------------------------------------------- */

describe("finance fee components", () => {
  it("creates components with unique codes and rejects invalid input", async () => {
    const setup = await boot();
    const list = await setup.owner.query(api.finance.feeComponents, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(list.items).toHaveLength(2);
    expect(list.canManage).toBe(true);
    expect(list.items.map((row) => row.code).sort()).toEqual(["EXAM", "TUIT"]);

    await expect(
      setup.owner.mutation(api.finance.createFeeComponent, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        name: "Tuition fee copy",
        code: "TUIT",
        category: "Academic",
        frequency: "annual",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      setup.owner.mutation(api.finance.createFeeComponent, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        name: "Transport",
        code: "TRNS",
        category: "Transport",
        frequency: "annual",
        defaultAmountMinor: -1,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("archives a component without touching existing structures", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    await setup.owner.mutation(api.finance.updateFeeComponent, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      componentId: setup.examId,
      status: "inactive",
    });
    const archived = await setup.owner.query(api.finance.feeComponents, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      status: "inactive",
    });
    expect(archived.items.map((row) => row.code)).toEqual(["EXAM"]);

    const structures = await setup.owner.query(api.finance.feeStructures, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(structures.items[0].id).toBe(structure.structureId);
    expect(structures.items[0].totalMinor).toBe(GROSS_MINOR);
  });
});

describe("finance fee structures", () => {
  it("creates a structure whose total is the sum of its components", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    expect(structure.structureId).toBeTruthy();

    const list = await setup.owner.query(api.finance.feeStructures, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      name: "Grade 5 annual fees",
      className: "Grade 5",
      totalMinor: GROSS_MINOR,
      status: "active",
    });
  });

  it("rejects empty, zero-valued and duplicate component lists", async () => {
    const setup = await boot();
    await expect(
      makeStructure(setup, { name: "Empty", components: [] }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      makeStructure(setup, {
        name: "Zero amount",
        components: [{ feeComponentId: setup.tuitionId, amountMinor: 0 }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      makeStructure(setup, {
        name: "Duplicate",
        components: [
          { feeComponentId: setup.tuitionId, amountMinor: TUITION_MINOR },
          { feeComponentId: setup.tuitionId, amountMinor: EXAM_MINOR },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await makeStructure(setup);
    await expect(
      makeStructure(setup, {
        components: [{ feeComponentId: setup.tuitionId, amountMinor: 1 }],
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("refuses a structure that references another school's class", async () => {
    const t = convexTest(schema, modules);
    const alpha = await setupSchool(t, "Alpha");
    const beta = await setupSchool(t, "Beta");

    await expect(
      makeStructure(alpha, { classId: beta.classId }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await expect(
      makeStructure(alpha, { academicYearId: beta.yearId }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Invoice generation                                                         */
/* -------------------------------------------------------------------------- */

describe("invoice generation", () => {
  it("previews, then issues one invoice per active enrollment", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);

    const preview = await generate(setup, structure.structureId, {
      preview: true,
      issue: false,
    });
    expect(preview).toMatchObject({
      preview: true,
      newCount: 2,
      skippedCount: 0,
      totalMinor: GROSS_MINOR,
    });

    const issued = await generate(setup, structure.structureId);
    expect(issued).toMatchObject({ created: 2, skipped: 0 });

    const list = await setup.owner.query(api.finance.invoices, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(list.items).toHaveLength(2);
    const numbers = list.items.map((row) => row.number);
    expect(new Set(numbers).size).toBe(2);
    for (const number of numbers) {
      expect(number).toMatch(/^INV-\d{6}$/);
    }
    for (const row of list.items) {
      expect(row).toMatchObject({
        status: "issued",
        grossMinor: GROSS_MINOR,
        concessionMinor: 0,
        totalMinor: GROSS_MINOR,
        paidMinor: 0,
        outstandingMinor: GROSS_MINOR,
      });
    }
  });

  it("never bills the same student twice for the same scope", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    await generate(setup, structure.structureId);

    const again = await generate(setup, structure.structureId);
    expect(again).toMatchObject({ created: 0, skipped: 2 });

    const list = await setup.owner.query(api.finance.invoices, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(list.total).toBe(2);
  });

  it("rejects billing a student with no active enrollment", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const strangerId = await registerStudent(
      setup.owner,
      setup.tenant,
      "Unenrolled",
      "Child",
    );

    await expect(
      generate(setup, structure.structureId, { studentId: strangerId }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });

  it("keeps issued invoice terms when the structure changes later", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);

    await setup.owner.mutation(api.finance.updateFeeStructure, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      structureId: structure.structureId,
      components: [
        { feeComponentId: setup.tuitionId, amountMinor: 900_000 },
      ],
    });

    const detail = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    expect(detail.invoice.grossMinor).toBe(GROSS_MINOR);
    expect(detail.invoice.totalMinor).toBe(GROSS_MINOR);
    expect(detail.invoice.lines).toHaveLength(2);
    expect(detail.invoice.lines[0].amountMinor).toBe(TUITION_MINOR);
  });

  it("applies only approved concessions and caps the discount at the gross amount", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);

    const fixed = await setup.owner.mutation(api.finance.createConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      studentId: setup.studentId,
      academicYearId: setup.yearId,
      name: "Merit scholarship",
      type: "merit",
      mode: "fixed",
      valueMinor: 100_000,
      reason: "Top of class",
    });
    await setup.owner.mutation(api.finance.decideConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      concessionId: fixed.concessionId,
      decision: "approved",
    });

    const percent = await setup.owner.mutation(api.finance.createConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      studentId: setup.studentId,
      academicYearId: setup.yearId,
      name: "Sibling concession",
      type: "sibling",
      mode: "percent",
      valueMinor: 1_000, // 10%
    });
    await setup.owner.mutation(api.finance.decideConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      concessionId: percent.concessionId,
      decision: "approved",
    });

    await setup.owner.mutation(api.finance.createConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      studentId: setup.studentId,
      academicYearId: setup.yearId,
      name: "Pending request",
      type: "need_based",
      mode: "fixed",
      valueMinor: 5_000,
    });

    const invoiceId = await firstInvoice(setup, structure.structureId);
    const detail = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });

    const expectedPercent = Math.floor((GROSS_MINOR * 1_000) / 10_000);
    const expectedConcession = 100_000 + expectedPercent;
    expect(detail.invoice.concessionMinor).toBe(expectedConcession);
    expect(detail.invoice.totalMinor).toBe(GROSS_MINOR - expectedConcession);
    expect(detail.invoice.appliedConcessions).toHaveLength(2);
    expect(
      detail.invoice.appliedConcessions.map((row) => row.name).sort(),
    ).toEqual(["Merit scholarship", "Sibling concession"]);
  });

  it("refuses a scope with no eligible enrollments", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const otherSection = await setup.owner.mutation(api.academics.createSection, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      classId: setup.classId,
      name: "B",
      capacity: 40,
      classTeacherMembershipId: null,
    });

    await expect(
      generate(setup, structure.structureId, {
        sectionId: otherSection.sectionId,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Invoice lifecycle                                                          */
/* -------------------------------------------------------------------------- */

describe("invoice lifecycle", () => {
  it("issues drafts once and refuses to re-issue", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const draft = await generate(setup, structure.structureId, {
      issue: false,
      studentId: setup.studentId,
    });
    const invoiceId = draft.invoiceIds[0];

    const before = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    expect(before.invoice.status).toBe("draft");
    expect(before.invoice.issuedAt).toBeNull();

    await setup.owner.mutation(api.finance.issueInvoice, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    await expect(
      setup.owner.mutation(api.finance.issueInvoice, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        invoiceId,
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });

  it("cancels only unpaid invoices and blocks payments afterwards", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);

    await setup.owner.mutation(api.finance.cancelInvoice, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
      reason: "Billed in error",
    });
    const detail = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    expect(detail.invoice.status).toBe("cancelled");

    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId),
      ),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Cancelling twice is idempotent rather than an error.
    await expect(
      setup.owner.mutation(api.finance.cancelInvoice, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        invoiceId,
        reason: "Billed in error",
      }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("refuses to cancel an invoice that already carries payments", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);
    await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId, { amountMinor: 100_000 }),
    );

    await expect(
      setup.owner.mutation(api.finance.cancelInvoice, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        invoiceId,
        reason: "Trying to cancel a paid invoice",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Payments and receipts                                                      */
/* -------------------------------------------------------------------------- */

describe("payment recording", () => {
  it("records a full payment, settles the invoice and issues a receipt", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);

    const payment = await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId, { reference: "CASH-001" }),
    );
    expect(payment).toMatchObject({
      paidMinor: GROSS_MINOR,
      outstandingMinor: 0,
      invoiceStatus: "paid",
    });
    expect(payment.receiptNumber).toMatch(/^RCP-\d{6}$/);

    const receipt = await setup.owner.query(api.finance.receiptDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      receiptNumber: payment.receiptNumber,
    });
    expect(receipt.receipt.amountMinor).toBe(GROSS_MINOR);
    expect(receipt.invoice?.outstandingMinor).toBe(0);
    expect(receipt.student?.name).toBe("Aarav Sharma");
    expect(receipt.payment?.method).toBe("cash");

    const detail = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    expect(detail.payments).toHaveLength(1);
    expect(detail.payments[0].receiptNumber).toBe(payment.receiptNumber);
  });

  it("supports partial payments and keeps an exact outstanding balance", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);

    const first = await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId, { amountMinor: 200_000 }),
    );
    expect(first).toMatchObject({
      paidMinor: 200_000,
      outstandingMinor: GROSS_MINOR - 200_000,
      invoiceStatus: "partially_paid",
    });

    const second = await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId, {
        amountMinor: GROSS_MINOR - 200_000,
        method: "upi",
        reference: "UPI-998877",
      }),
    );
    expect(second).toMatchObject({
      paidMinor: GROSS_MINOR,
      outstandingMinor: 0,
      invoiceStatus: "paid",
    });
    expect(second.receiptNumber).not.toBe(first.receiptNumber);

    const payments = await setup.owner.query(api.finance.payments, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      studentId: setup.studentId,
    });
    expect(payments.items).toHaveLength(2);
    expect(payments.canRecord).toBe(true);
    expect(
      payments.items.every((row) => Boolean(row.receiptNumber)),
    ).toBe(true);
  });

  it("rejects overpayments, invalid amounts, methods and draft invoices", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);

    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId, { amountMinor: GROSS_MINOR + 1 }),
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId, { amountMinor: 0 }),
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId, { amountMinor: 12_500.5 }),
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId, { method: "crypto" }),
      ),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const draft = await generate(setup, structure.structureId, {
      issue: false,
      studentId: setup.otherStudentId,
    });
    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, draft.invoiceIds[0]),
      ),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });

  it("blocks further payments once an invoice is fully paid", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);
    await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId),
    );

    await expect(
      setup.owner.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId, { amountMinor: 1_000 }),
      ),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Refunds                                                                    */
/* -------------------------------------------------------------------------- */

describe("refunds", () => {
  it("enforces the refundable amount and approves once", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);
    const payment = await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId, { amountMinor: 200_000 }),
    );

    await expect(
      setup.owner.mutation(api.finance.requestRefund, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        paymentId: payment.paymentId,
        amountMinor: 250_000,
        reason: "Over the paid amount",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const request = await setup.owner.mutation(api.finance.requestRefund, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      paymentId: payment.paymentId,
      amountMinor: 100_000,
      reason: "Duplicate admission charge",
    });
    expect(request.duplicate).toBe(false);

    const duplicate = await setup.owner.mutation(api.finance.requestRefund, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      paymentId: payment.paymentId,
      amountMinor: 100_000,
      reason: "Duplicate admission charge",
    });
    expect(duplicate).toMatchObject({
      refundId: request.refundId,
      duplicate: true,
    });

    await setup.owner.mutation(api.finance.decideRefund, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      refundId: request.refundId,
      decision: "approved",
    });

    await expect(
      setup.owner.mutation(api.finance.decideRefund, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        refundId: request.refundId,
        decision: "approved",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });

    // Refunds never rewrite the invoice balance silently.
    const detail = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    expect(detail.invoice.paidMinor).toBe(200_000);
    expect(detail.refunds[0]).toMatchObject({
      amountMinor: 100_000,
      status: "approved",
    });
  });

  it("rejects refunds on payments from another school", async () => {
    const t = convexTest(schema, modules);
    const alpha = await setupSchool(t, "Alpha");
    const beta = await setupSchool(t, "Beta");
    const alphaStructure = await makeStructure(alpha);
    const invoiceId = await firstInvoice(alpha, alphaStructure.structureId);
    const payment = await alpha.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(alpha, invoiceId),
    );

    await expect(
      beta.owner.mutation(api.finance.requestRefund, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        paymentId: payment.paymentId,
        amountMinor: 1_000,
        reason: "Cross tenant attempt",
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Concessions                                                                */
/* -------------------------------------------------------------------------- */

describe("concessions", () => {
  it("requires an approval decision and caps percentage concessions", async () => {
    const setup = await boot();
    await expect(
      setup.owner.mutation(api.finance.createConcession, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        studentId: setup.studentId,
        academicYearId: setup.yearId,
        name: "Impossible discount",
        type: "merit",
        mode: "percent",
        valueMinor: 20_000,
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    const created = await setup.owner.mutation(api.finance.createConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      studentId: setup.studentId,
      academicYearId: setup.yearId,
      name: "Need based",
      type: "need_based",
      mode: "fixed",
      valueMinor: 50_000,
    });

    const list = await setup.owner.query(api.finance.concessions, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      status: "pending",
    });
    expect(list.items).toHaveLength(1);
    expect(list.canApprove).toBe(true);

    await setup.owner.mutation(api.finance.decideConcession, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      concessionId: created.concessionId,
      decision: "approved",
      note: "Verified documents",
    });

    await expect(
      setup.owner.mutation(api.finance.decideConcession, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        concessionId: created.concessionId,
        decision: "rejected",
      }),
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

/* -------------------------------------------------------------------------- */
/* Late fees                                                                  */
/* -------------------------------------------------------------------------- */

describe("late fees", () => {
  it("charges a configured flat fee once per month and never twice", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);

    await expect(
      setup.owner.mutation(api.finance.applyLateFees, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        asOfMonth: "2026-10",
      }),
    ).rejects.toMatchObject({ data: { code: "VALIDATION" } });

    await setup.owner.mutation(api.finance.updateFinanceSettings, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      lateFeeEnabled: true,
      lateFeeGraceDays: 0,
      lateFeeFlatMinor: 5_000,
    });

    const dueDate = Date.now() - 10 * DAY;
    const result = await generate(setup, structure.structureId, { dueDate });
    const invoiceId = result.invoiceIds[0];

    const applied = await setup.owner.mutation(api.finance.applyLateFees, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      asOfMonth: "2026-10",
    });
    expect(applied).toMatchObject({ applied: 2, alreadyCharged: 0 });

    const detail = await setup.owner.query(api.finance.invoiceDetail, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      invoiceId,
    });
    expect(detail.invoice.lateFeeMinor).toBe(5_000);
    expect(detail.invoice.totalMinor).toBe(GROSS_MINOR + 5_000);

    const retried = await setup.owner.mutation(api.finance.applyLateFees, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      asOfMonth: "2026-10",
    });
    expect(retried).toMatchObject({ applied: 0, alreadyCharged: 2 });

    await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId, { amountMinor: GROSS_MINOR + 5_000 }),
    );
    const settled = await setup.owner.mutation(api.finance.applyLateFees, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      asOfMonth: "2026-11",
    });
    // The second student's invoice is still unpaid, so it still accrues a fee.
    expect(settled).toMatchObject({ applied: 1, settled: 1 });
  });
});

/* -------------------------------------------------------------------------- */
/* Dashboard, reports and exports                                             */
/* -------------------------------------------------------------------------- */

describe("finance dashboard and reports", () => {
  it("reports honest empty states before any invoice exists", async () => {
    const setup = await boot();
    const dashboard = await setup.owner.query(api.finance.financeDashboard, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(dashboard).toMatchObject({
      invoicedMinor: 0,
      collectedMinor: 0,
      outstandingMinor: 0,
      overdueCount: 0,
      partiallyPaid: 0,
      unpaid: 0,
      empty: true,
    });

    const reports = await setup.owner.query(api.finance.financeReports, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(reports.totals.invoicedMinor).toBe(0);
    expect(reports.byClass).toHaveLength(0);
    expect(reports.outstanding).toHaveLength(0);
  });

  it("derives dashboard and report figures from recorded invoices and payments", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const result = await generate(setup, structure.structureId);
    const [firstId, secondId] = result.invoiceIds;

    await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, firstId, { amountMinor: 200_000, method: "cash" }),
    );
    await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, secondId, {
        amountMinor: GROSS_MINOR,
        method: "bank_transfer",
        reference: "NEFT-4477",
      }),
    );

    const dashboard = await setup.owner.query(api.finance.financeDashboard, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(dashboard).toMatchObject({
      invoicedMinor: GROSS_MINOR * 2,
      collectedMinor: GROSS_MINOR + 200_000,
      outstandingMinor: GROSS_MINOR - 200_000,
      partiallyPaid: 1,
      unpaid: 0,
      empty: false,
    });
    expect(dashboard.recentPayments).toHaveLength(2);

    const reports = await setup.owner.query(api.finance.financeReports, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
    });
    expect(reports.totals).toMatchObject({
      invoicedMinor: GROSS_MINOR * 2,
      collectedMinor: GROSS_MINOR + 200_000,
      refundedMinor: 0,
    });
    expect(reports.byClass).toEqual([
      {
        name: "Grade 5",
        invoicedMinor: GROSS_MINOR * 2,
        collectedMinor: GROSS_MINOR + 200_000,
      },
    ]);
    expect(reports.byMethod).toEqual(
      expect.arrayContaining([
        { method: "cash", amountMinor: 200_000 },
        { method: "bank_transfer", amountMinor: GROSS_MINOR },
      ]),
    );
    expect(reports.outstanding).toHaveLength(1);
    expect(reports.outstanding[0].outstandingMinor).toBe(GROSS_MINOR - 200_000);
  });

  it("scopes the student statement to that student's invoices", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    await generate(setup, structure.structureId);

    const statement = await setup.owner.query(api.finance.studentStatement, {
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      studentId: setup.studentId,
    });
    expect(statement.student.name).toBe("Aarav Sharma");
    expect(statement.invoices).toHaveLength(1);
    expect(statement.totals.invoicedMinor).toBe(GROSS_MINOR);
  });
});

describe("finance export safety", () => {
  it("neutralizes spreadsheet formulas and quotes unsafe cells", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+91 98765 43210")).toBe("'+91 98765 43210");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell('He said "hi", ok')).toBe('"He said ""hi"", ok"');
    expect(toCsv(["student"], [{ student: "-Aarav" }])).toBe(
      "student\r\n'-Aarav\r\n",
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Authorization and tenant isolation                                         */
/* -------------------------------------------------------------------------- */

describe("finance access control", () => {
  it("rejects unauthenticated access", async () => {
    const setup = await boot();
    await expect(
      setup.t.query(api.finance.financeDashboard, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });

    await expect(
      setup.t.mutation(api.finance.createFeeComponent, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        name: "No session",
        code: "NONE",
        category: "Academic",
        frequency: "annual",
      }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });

  it("gives a principal read-only finance visibility", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);

    const principalId = await makeUser(
      setup.t,
      "principal@finance.test",
      "Priya Principal",
    );
    await addSchoolMembership(setup.t, {
      userId: principalId,
      organizationId: setup.tenant.organizationId,
      schoolId: setup.tenant.schoolId,
      roleKey: "principal",
    });
    const principal = setup.t.withIdentity({ subject: principalId });

    await expect(
      principal.query(api.finance.financeDashboard, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
      }),
    ).resolves.toMatchObject({ invoicedMinor: GROSS_MINOR });

    await expect(
      principal.query(api.finance.financeReports, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
      }),
    ).resolves.toBeTruthy();

    await expect(
      principal.mutation(
        api.finance.recordPayment,
        paymentArgs(setup, invoiceId, { amountMinor: 10_000 }),
      ),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      principal.mutation(api.finance.createFeeStructure, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        academicYearId: setup.yearId,
        name: "Principal structure",
        components: [
          { feeComponentId: setup.tuitionId, amountMinor: 10_000 },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    await expect(
      principal.mutation(api.finance.updateFinanceSettings, {
        organizationId: setup.tenant.organizationId,
        schoolId: setup.tenant.schoolId,
        lateFeeEnabled: true,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  });

  it("keeps invoices, payments and receipts inside one school", async () => {
    const t = convexTest(schema, modules);
    const alpha = await setupSchool(t, "Alpha");
    const beta = await setupSchool(t, "Beta");
    const alphaStructure = await makeStructure(alpha);
    const alphaInvoice = await firstInvoice(alpha, alphaStructure.structureId);
    const alphaPayment = await alpha.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(alpha, alphaInvoice),
    );

    // A scoped query only ever sees the caller's school.
    const betaInvoices = await beta.owner.query(api.finance.invoices, {
      organizationId: beta.tenant.organizationId,
      schoolId: beta.tenant.schoolId,
    });
    expect(betaInvoices.total).toBe(0);

    // Reading another school's document through your own school is refused.
    await expect(
      beta.owner.query(api.finance.invoiceDetail, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        invoiceId: alphaInvoice,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    await expect(
      beta.owner.query(api.finance.receiptDetail, {
        organizationId: beta.tenant.organizationId,
        schoolId: beta.tenant.schoolId,
        receiptNumber: alphaPayment.receiptNumber,
      }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });

    // Claiming another tenant's organization is a permission failure.
    await expect(
      beta.owner.query(api.finance.invoices, {
        organizationId: alpha.tenant.organizationId,
        schoolId: alpha.tenant.schoolId,
      }),
    ).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });

    // Billing with another school's structure is refused.
    await expect(
      generate(beta, alphaStructure.structureId),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("persists audit events for fee, invoice and payment activity", async () => {
    const setup = await boot();
    const structure = await makeStructure(setup);
    const invoiceId = await firstInvoice(setup, structure.structureId);
    await setup.owner.mutation(
      api.finance.recordPayment,
      paymentArgs(setup, invoiceId),
    );

    const actions = await setup.t.run(async (ctx) => {
      const rows = await ctx.db.query("auditLogs").collect();
      return rows.map((row) => row.action);
    });
    expect(actions).toContain("finance.fee_component.created");
    expect(actions).toContain("finance.fee_structure.created");
    expect(actions).toContain("finance.invoice.generated");
    expect(actions).toContain("finance.payment.recorded");
  });
});
