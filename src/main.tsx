import "@vly-ai/integrations";
import "../style.css";
import "./app.css";
import { Toaster } from "@/components/ui/sonner";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { RequireAuth } from "@/components/RequireAuth";
import { SchoolLayout } from "./pages/app/school/shared";
import { PortalSchoolGate } from "./pages/app/portals/shared";
import { VlyToolbar } from "../vly-toolbar-readonly.tsx";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import React, { StrictMode, useEffect, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router";
import "./index.css";

const Landing = lazy(() => import("./pages/Landing.tsx"));
const Login = lazy(() => import("./pages/Login.tsx"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword.tsx"));
const ResetPassword = lazy(() => import("./pages/ResetPassword.tsx"));
const AcceptInvitation = lazy(() => import("./pages/AcceptInvitation.tsx"));
const AcceptPortalLink = lazy(() => import("./pages/AcceptPortalLink.tsx"));
const Legal = lazy(() => import("./pages/Legal.tsx"));
const NotFound = lazy(() => import("./pages/NotFound.tsx"));
const AppShell = lazy(() => import("./pages/app/AppShell.tsx"));
const PlatformShell = lazy(() => import("./pages/app/PlatformShell.tsx"));

const PlatformOverview = lazy(
  () => import("./pages/app/platform/Overview.tsx"),
);
const PlatformOrganizations = lazy(
  () => import("./pages/app/platform/Organizations.tsx"),
);
const PlatformOrganizationDetail = lazy(
  () => import("./pages/app/platform/OrganizationDetail.tsx"),
);
const PlatformSchools = lazy(
  () => import("./pages/app/platform/Schools.tsx"),
);
const PlatformSchoolDetail = lazy(
  () => import("./pages/app/platform/SchoolDetail.tsx"),
);
const PlatformUsers = lazy(() => import("./pages/app/platform/Users.tsx"));
const PlatformMemberships = lazy(
  () => import("./pages/app/platform/Memberships.tsx"),
);
const PlatformRoles = lazy(() => import("./pages/app/platform/Roles.tsx"));
const PlatformLeads = lazy(() => import("./pages/app/platform/Leads.tsx"));
const PlatformLeadDetail = lazy(
  () => import("./pages/app/platform/LeadDetail.tsx"),
);
const PlatformSubscriptions = lazy(
  () => import("./pages/app/platform/Subscriptions.tsx"),
);
const PlatformSupport = lazy(
  () => import("./pages/app/platform/Support.tsx"),
);
const PlatformHealth = lazy(() => import("./pages/app/platform/Health.tsx"));
const PlatformAuditLogs = lazy(
  () => import("./pages/app/platform/AuditLogs.tsx"),
);
const PlatformSettings = lazy(
  () => import("./pages/app/platform/Settings.tsx"),
);

const Overview = lazy(() => import("./pages/app/Overview.tsx"));
const Account = lazy(() => import("./pages/app/Account.tsx"));
const Billing = lazy(() => import("./pages/app/Billing.tsx"));
const CustomQuote = lazy(() => import("./pages/app/billing/CustomQuote.tsx"));
const SchoolPaymentGateway = lazy(
  () => import("./pages/app/school/settings/PaymentGateway.tsx"),
);
const SchoolBranding = lazy(
  () => import("./pages/app/school/settings/Branding.tsx"),
);
const OnlinePayments = lazy(
  () => import("./pages/app/school/finance/OnlinePayments.tsx"),
);
const PlatformPaymentGateway = lazy(
  () => import("./pages/app/platform/PaymentGateway.tsx"),
);
const PlatformQuotations = lazy(
  () => import("./pages/app/platform/Quotations.tsx"),
);
const PlatformPrintRequests = lazy(
  () => import("./pages/app/platform/PrintRequests.tsx"),
);

const SchoolOverview = lazy(() => import("./pages/app/school/Overview.tsx"));
const SchoolProfile = lazy(() => import("./pages/app/school/Profile.tsx"));
const SchoolBranches = lazy(() => import("./pages/app/school/Branches.tsx"));
const SchoolBranchDetail = lazy(
  () => import("./pages/app/school/BranchDetail.tsx"),
);
const SchoolAcademicYears = lazy(
  () => import("./pages/app/school/AcademicYears.tsx"),
);
const SchoolClasses = lazy(() => import("./pages/app/school/Classes.tsx"));
const SchoolClassDetail = lazy(
  () => import("./pages/app/school/ClassDetail.tsx"),
);
const SchoolSubjects = lazy(() => import("./pages/app/school/Subjects.tsx"));
const SchoolStaff = lazy(() => import("./pages/app/school/Staff.tsx"));
const SchoolRoles = lazy(() => import("./pages/app/school/Roles.tsx"));
const SchoolCalendar = lazy(() => import("./pages/app/school/Calendar.tsx"));
const SchoolSettings = lazy(() => import("./pages/app/school/Settings.tsx"));
const SchoolAuditLogs = lazy(() => import("./pages/app/school/AuditLogs.tsx"));
const SchoolTimetable = lazy(() => import("./pages/app/school/Time.tsx"));
const AdmissionsOverview = lazy(
  () => import("./pages/app/school/admissions/Overview.tsx"),
);
const AdmissionsEnquiries = lazy(
  () => import("./pages/app/school/admissions/Enquiries.tsx"),
);
const AdmissionsEnquiryDetail = lazy(
  () => import("./pages/app/school/admissions/EnquiryDetail.tsx"),
);
const AdmissionsApplications = lazy(
  () => import("./pages/app/school/admissions/Applications.tsx"),
);
const AdmissionsApplicationDetail = lazy(
  () => import("./pages/app/school/admissions/ApplicationDetail.tsx"),
);
const AdmissionsSettings = lazy(
  () => import("./pages/app/school/admissions/Settings.tsx"),
);
const StudentsDirectory = lazy(
  () => import("./pages/app/school/students/Students.tsx"),
);
const StudentNew = lazy(
  () => import("./pages/app/school/students/NewStudent.tsx"),
);
const StudentDetail = lazy(
  () => import("./pages/app/school/students/StudentDetail.tsx"),
);
const StudentEdit = lazy(
  () => import("./pages/app/school/students/EditStudent.tsx"),
);
const StudentImport = lazy(
  () => import("./pages/app/school/students/ImportStudents.tsx"),
);
const StudentExport = lazy(
  () => import("./pages/app/school/students/ExportStudents.tsx"),
);
const StudentIdCards = lazy(
  () => import("./pages/app/school/students/IdCards.tsx"),
);
const Enrollments = lazy(
  () => import("./pages/app/school/enrollments/Enrollments.tsx"),
);
const SchoolAttendance = lazy(
  () => import("./pages/app/school/Attendance.tsx"),
);
const SchoolAttendanceEntry = lazy(
  () => import("./pages/app/school/attendance/Entry.tsx"),
);
const SchoolAttendanceReport = lazy(
  () => import("./pages/app/school/attendance/Report.tsx"),
);
const SchoolAttendanceSettings = lazy(
  () => import("./pages/app/school/attendance/Settings.tsx"),
);
const SchoolLibrary = lazy(() => import("./pages/app/school/Library.tsx"));
const SchoolLibraryCatalogue = lazy(
  () => import("./pages/app/school/library/Catalogue.tsx"),
);
const SchoolLibraryCirculation = lazy(
  () => import("./pages/app/school/library/Circulation.tsx"),
);
const SchoolLibraryFines = lazy(
  () => import("./pages/app/school/library/Fines.tsx"),
);
const SchoolLibraryReports = lazy(
  () => import("./pages/app/school/library/Reports.tsx"),
);
const SchoolLibrarySettings = lazy(
  () => import("./pages/app/school/library/Settings.tsx"),
);
const SchoolTransport = lazy(() => import("./pages/app/school/Transport.tsx"));
const SchoolTransportRoutes = lazy(
  () => import("./pages/app/school/transport/Routes.tsx"),
);
const SchoolTransportVehicles = lazy(
  () => import("./pages/app/school/transport/Vehicles.tsx"),
);
const SchoolTransportAssignments = lazy(
  () => import("./pages/app/school/transport/Assignments.tsx"),
);
const SchoolTransportTrips = lazy(
  () => import("./pages/app/school/transport/Trips.tsx"),
);
const SchoolTransportReports = lazy(
  () => import("./pages/app/school/transport/Reports.tsx"),
);
const SchoolTransportDevices = lazy(
  () => import("./pages/app/school/transport/Devices.tsx"),
);
const LibrarianPortal = lazy(
  () => import("./pages/app/portals/librarian/Overview.tsx"),
);
const DriverPortal = lazy(
  () => import("./pages/app/portals/driver/Overview.tsx"),
);
const SchoolFinance = lazy(() => import("./pages/app/school/Finance.tsx"));
const SchoolFeeStructures = lazy(
  () => import("./pages/app/school/finance/FeeStructures.tsx"),
);
const SchoolFinanceInvoices = lazy(
  () => import("./pages/app/school/finance/Invoices.tsx"),
);
const SchoolFinancePayments = lazy(
  () => import("./pages/app/school/finance/Payments.tsx"),
);
const SchoolFinanceConcessions = lazy(
  () => import("./pages/app/school/finance/Concessions.tsx"),
);
const SchoolFinanceRefunds = lazy(
  () => import("./pages/app/school/finance/Refunds.tsx"),
);
const SchoolFinanceReports = lazy(
  () => import("./pages/app/school/finance/Reports.tsx"),
);
const SchoolFinanceSettings = lazy(
  () => import("./pages/app/school/finance/Settings.tsx"),
);
const SchoolExaminations = lazy(
  () => import("./pages/app/school/Examinations.tsx"),
);
const SchoolExamDefinitions = lazy(
  () => import("./pages/app/school/exams/Exams.tsx"),
);
const SchoolExamTypes = lazy(
  () => import("./pages/app/school/exams/Types.tsx"),
);
const SchoolExamGradeScales = lazy(
  () => import("./pages/app/school/exams/GradeScales.tsx"),
);
const SchoolExamSchedules = lazy(
  () => import("./pages/app/school/exams/Schedules.tsx"),
);
const SchoolExamScheduleDetail = lazy(
  () => import("./pages/app/school/exams/ScheduleDetail.tsx"),
);
const SchoolExamSubjects = lazy(
  () => import("./pages/app/school/exams/Subjects.tsx"),
);
const SchoolExamMarks = lazy(
  () => import("./pages/app/school/exams/Marks.tsx"),
);
const SchoolExamMarksDetail = lazy(
  () => import("./pages/app/school/exams/MarksDetail.tsx"),
);
const SchoolExamReview = lazy(
  () => import("./pages/app/school/exams/Review.tsx"),
);
const SchoolExamResults = lazy(
  () => import("./pages/app/school/exams/Results.tsx"),
);
const SchoolExamReportCards = lazy(
  () => import("./pages/app/school/exams/ReportCards.tsx"),
);
const SchoolExamReportCardDetail = lazy(
  () => import("./pages/app/school/exams/ReportCardDetail.tsx"),
);
const SchoolExamReports = lazy(
  () => import("./pages/app/school/exams/Reports.tsx"),
);
const SchoolExamSettings = lazy(
  () => import("./pages/app/school/exams/Settings.tsx"),
);
const SchoolPortalAccess = lazy(
  () => import("./pages/app/school/PortalAccess.tsx"),
);

const FacultyOverview = lazy(
  () => import("./pages/app/portals/faculty/Overview.tsx"),
);
const FacultyClasses = lazy(
  () => import("./pages/app/portals/faculty/Classes.tsx"),
);
const FacultyClassDetail = lazy(
  () => import("./pages/app/portals/faculty/ClassDetail.tsx"),
);
const FacultyStudentDetail = lazy(
  () => import("./pages/app/portals/faculty/StudentDetail.tsx"),
);
const FacultyExaminations = lazy(
  () => import("./pages/app/portals/faculty/Examinations.tsx"),
);
const FacultyExamDetail = lazy(
  () => import("./pages/app/portals/faculty/ExamDetail.tsx"),
);
const FacultyMarks = lazy(
  () => import("./pages/app/portals/faculty/Marks.tsx"),
);
const FacultyMarksDetail = lazy(
  () => import("./pages/app/portals/faculty/MarksDetail.tsx"),
);
const FacultyResults = lazy(
  () => import("./pages/app/portals/faculty/Results.tsx"),
);
const FacultyProfile = lazy(
  () => import("./pages/app/portals/faculty/Profile.tsx"),
);
const FacultyQuizzes = lazy(
  () => import("./pages/app/portals/faculty/Quizzes.tsx"),
);
const FacultyQuizDetail = lazy(
  () => import("./pages/app/portals/faculty/QuizDetail.tsx"),
);
const FacultyQuizGrading = lazy(
  () => import("./pages/app/portals/faculty/QuizGrading.tsx"),
);
const FacultyQuizReport = lazy(
  () => import("./pages/app/portals/faculty/QuizReport.tsx"),
);
const FacultyQuizBank = lazy(
  () => import("./pages/app/portals/faculty/QuizBank.tsx"),
);

const ParentOverview = lazy(
  () => import("./pages/app/portals/parent/Overview.tsx"),
);
const ParentChildren = lazy(
  () => import("./pages/app/portals/parent/Children.tsx"),
);
const ParentChildDetail = lazy(
  () => import("./pages/app/portals/parent/ChildDetail.tsx"),
);
const ParentChildResults = lazy(
  () => import("./pages/app/portals/parent/ChildResults.tsx"),
);
const ParentChildQuizzes = lazy(
  () => import("./pages/app/portals/parent/ChildQuizzes.tsx"),
);
const ParentChildReportCards = lazy(
  () => import("./pages/app/portals/parent/ChildReportCards.tsx"),
);
const ParentChildFees = lazy(
  () => import("./pages/app/portals/parent/ChildFees.tsx"),
);
const ParentChildProfile = lazy(
  () => import("./pages/app/portals/parent/ChildProfile.tsx"),
);
const ParentProfile = lazy(
  () => import("./pages/app/portals/parent/Profile.tsx"),
);

const StudentOverview = lazy(
  () => import("./pages/app/portals/student/Overview.tsx"),
);
const StudentProfile = lazy(
  () => import("./pages/app/portals/student/Profile.tsx"),
);
const StudentAcademics = lazy(
  () => import("./pages/app/portals/student/Academics.tsx"),
);
const StudentExaminations = lazy(
  () => import("./pages/app/portals/student/Examinations.tsx"),
);
const StudentQuizzes = lazy(
  () => import("./pages/app/portals/student/Quizzes.tsx"),
);
const StudentQuizAttempt = lazy(
  () => import("./pages/app/portals/student/QuizAttempt.tsx"),
);
const StudentResults = lazy(
  () => import("./pages/app/portals/student/Results.tsx"),
);
const StudentReportCards = lazy(
  () => import("./pages/app/portals/student/ReportCards.tsx"),
);
const StudentFees = lazy(
  () => import("./pages/app/portals/student/Fees.tsx"),
);
const SelectSchool = lazy(() => import("./pages/app/SelectSchool.tsx"));
const AccessDenied = lazy(() => import("./pages/app/AccessDenied.tsx"));

// The Phase 1 reveal system only hides content once JS has initialized.
document.documentElement.classList.add("js");

function RouteLoading() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <span className="route-loading-mark" aria-hidden="true" />
      <span>Loading Vidhyanth…</span>
    </div>
  );
}

/** Silent error boundary — if VlyToolbar crashes it renders nothing instead of
 *  crashing the whole app (e.g. hook errors in the browser runtime). */
class ToolbarErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: Error) {
    console.warn("[VlyToolbar] Caught error, toolbar disabled:", err.message);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

/** Hard guard so runtime errors never leave the preview as a blank page. */
class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string; stack: string }
> {
  state = { hasError: false, message: "", stack: "" };
  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error.message || "Unknown runtime error",
      stack: error.stack || "",
    };
  }
  componentDidCatch(err: Error) {
    console.error("[Preview] Root crash:", err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="route-loading">
          <div style={{ maxWidth: "32rem", textAlign: "center" }}>
            <p style={{ fontWeight: 600 }}>Something went wrong</p>
            <p style={{ color: "var(--color-muted)", fontSize: "0.85rem" }}>
              {this.state.message}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);

function SchoolIndexRedirect() {
  const location = useLocation();
  return (
    <Navigate
      to={{ pathname: "/app/school/overview", search: location.search }}
      replace
    />
  );
}

function RouteSyncer() {
  const location = useLocation();

  useEffect(() => {
    window.parent.postMessage(
      { type: "iframe-route-change", path: location.pathname },
      "*",
    );
    if (!location.hash) window.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname, location.hash]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.data?.type === "navigate") {
        if (event.data.direction === "back") window.history.back();
        if (event.data.direction === "forward") window.history.forward();
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootErrorBoundary>
      <ToolbarErrorBoundary>
        <VlyToolbar />
      </ToolbarErrorBoundary>
      <ConvexAuthProvider client={convex}>
        <BrowserRouter>
          <RouteSyncer />
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route path="/auth" element={<Login />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/accept-invitation" element={<AcceptInvitation />} />
              <Route path="/accept-portal-link" element={<AcceptPortalLink />} />
              <Route path="/privacy" element={<Legal policy="privacy" />} />
              <Route path="/terms" element={<Legal policy="terms" />} />
              <Route
                path="/app"
                element={
                  <RequireAuth>
                    <AppErrorBoundary>
                      <AppShell />
                    </AppErrorBoundary>
                  </RequireAuth>
                }
              >
                <Route index element={<Overview />} />
                <Route path="school" element={<SchoolLayout />}>
                  <Route index element={<SchoolIndexRedirect />} />
                  <Route path="overview" element={<SchoolOverview />} />
                  <Route path="profile" element={<SchoolProfile />} />
                  <Route path="branches" element={<SchoolBranches />} />
                  <Route
                    path="branches/:branchId"
                    element={<SchoolBranchDetail />}
                  />
                  <Route
                    path="academic-years"
                    element={<SchoolAcademicYears />}
                  />
                  <Route path="classes" element={<SchoolClasses />} />
                  <Route
                    path="classes/:classId"
                    element={<SchoolClassDetail />}
                  />
                  <Route path="subjects" element={<SchoolSubjects />} />
                  <Route path="timetable" element={<SchoolTimetable />} />
                  <Route path="staff" element={<SchoolStaff />} />
                  <Route path="roles" element={<SchoolRoles />} />
                  <Route path="calendar" element={<SchoolCalendar />} />
                  <Route path="settings" element={<SchoolSettings />} />
                  <Route path="audit-logs" element={<SchoolAuditLogs />} />
                  <Route path="admissions" element={<AdmissionsOverview />} />
                  <Route
                    path="admissions/enquiries"
                    element={<AdmissionsEnquiries />}
                  />
                  <Route
                    path="admissions/enquiries/:enquiryId"
                    element={<AdmissionsEnquiryDetail />}
                  />
                  <Route
                    path="admissions/applications"
                    element={<AdmissionsApplications />}
                  />
                  <Route
                    path="admissions/applications/:applicationId"
                    element={<AdmissionsApplicationDetail />}
                  />
                  <Route
                    path="admissions/settings"
                    element={<AdmissionsSettings />}
                  />
                  <Route path="students" element={<StudentsDirectory />} />
                  <Route path="students/new" element={<StudentNew />} />
                  <Route path="students/import" element={<StudentImport />} />
                  <Route path="students/export" element={<StudentExport />} />
                  <Route path="students/id-cards" element={<StudentIdCards />} />
                  <Route path="students/:studentId" element={<StudentDetail />} />
                  <Route
                    path="students/:studentId/edit"
                    element={<StudentEdit />}
                  />
                  <Route path="enrollments" element={<Enrollments />} />
                  <Route path="attendance" element={<SchoolAttendance />} />
                  <Route
                    path="attendance/entry"
                    element={<SchoolAttendanceEntry />}
                  />
                  <Route
                    path="attendance/report"
                    element={<SchoolAttendanceReport />}
                  />
                  <Route
                    path="attendance/settings"
                    element={<SchoolAttendanceSettings />}
                  />
                  <Route path="library" element={<SchoolLibrary />} />
                  <Route
                    path="library/catalogue"
                    element={<SchoolLibraryCatalogue />}
                  />
                  <Route
                    path="library/circulation"
                    element={<SchoolLibraryCirculation />}
                  />
                  <Route path="library/fines" element={<SchoolLibraryFines />} />
                  <Route
                    path="library/reports"
                    element={<SchoolLibraryReports />}
                  />
                  <Route
                    path="library/settings"
                    element={<SchoolLibrarySettings />}
                  />
                  <Route path="transport" element={<SchoolTransport />} />
                  <Route
                    path="transport/routes"
                    element={<SchoolTransportRoutes />}
                  />
                  <Route
                    path="transport/vehicles"
                    element={<SchoolTransportVehicles />}
                  />
                  <Route
                    path="transport/assignments"
                    element={<SchoolTransportAssignments />}
                  />
                  <Route path="transport/trips" element={<SchoolTransportTrips />} />
                  <Route
                    path="transport/reports"
                    element={<SchoolTransportReports />}
                  />
                  <Route
                    path="transport/devices"
                    element={<SchoolTransportDevices />}
                  />
                  <Route path="finance" element={<SchoolFinance />} />
                  <Route
                    path="finance/fee-structures"
                    element={<SchoolFeeStructures />}
                  />
                  <Route
                    path="finance/invoices"
                    element={<SchoolFinanceInvoices />}
                  />
                  <Route
                    path="finance/payments"
                    element={<SchoolFinancePayments />}
                  />
                  <Route
                    path="finance/concessions"
                    element={<SchoolFinanceConcessions />}
                  />
                  <Route path="finance/refunds" element={<SchoolFinanceRefunds />} />
                  <Route
                    path="finance/reports"
                    element={<SchoolFinanceReports />}
                  />
                  <Route
                    path="finance/online-payments"
                    element={<OnlinePayments />}
                  />
                  <Route
                    path="settings/payment-gateway"
                    element={<SchoolPaymentGateway />}
                  />
                  <Route
                    path="settings/branding"
                    element={<SchoolBranding />}
                  />
                  <Route
                    path="finance/settings"
                    element={<SchoolFinanceSettings />}
                  />
                  <Route
                    path="examinations"
                    element={<SchoolExaminations />}
                  />
                  <Route
                    path="examinations/exams"
                    element={<SchoolExamDefinitions />}
                  />
                  <Route
                    path="examinations/types"
                    element={<SchoolExamTypes />}
                  />
                  <Route
                    path="examinations/grade-scales"
                    element={<SchoolExamGradeScales />}
                  />
                  <Route
                    path="examinations/schedules"
                    element={<SchoolExamSchedules />}
                  />
                  <Route
                    path="examinations/schedules/:id"
                    element={<SchoolExamScheduleDetail />}
                  />
                  <Route
                    path="examinations/subjects"
                    element={<SchoolExamSubjects />}
                  />
                  <Route
                    path="examinations/marks"
                    element={<SchoolExamMarks />}
                  />
                  <Route
                    path="examinations/marks/:id"
                    element={<SchoolExamMarksDetail />}
                  />
                  <Route
                    path="examinations/review"
                    element={<SchoolExamReview />}
                  />
                  <Route
                    path="examinations/results"
                    element={<SchoolExamResults />}
                  />
                  <Route
                    path="examinations/report-cards"
                    element={<SchoolExamReportCards />}
                  />
                  <Route
                    path="examinations/report-cards/:id"
                    element={<SchoolExamReportCardDetail />}
                  />
                  <Route
                    path="examinations/reports"
                    element={<SchoolExamReports />}
                  />
                  <Route
                    path="examinations/settings"
                    element={<SchoolExamSettings />}
                  />
                  <Route
                    path="portal-access"
                    element={<SchoolPortalAccess />}
                  />
                </Route>
                <Route path="faculty" element={<PortalSchoolGate />}>
                  <Route index element={<FacultyOverview />} />
                  <Route path="classes" element={<FacultyClasses />} />
                  <Route
                    path="classes/:classId"
                    element={<FacultyClassDetail />}
                  />
                  <Route
                    path="students/:studentId"
                    element={<FacultyStudentDetail />}
                  />
                  <Route path="examinations" element={<FacultyExaminations />} />
                  <Route path="examinations/:id" element={<FacultyExamDetail />} />
                  <Route path="marks" element={<FacultyMarks />} />
                  <Route path="marks/:id" element={<FacultyMarksDetail />} />
                  <Route path="results" element={<FacultyResults />} />
                  <Route path="quizzes" element={<FacultyQuizzes />} />
                  <Route path="quizzes/:id" element={<FacultyQuizDetail />} />
                  <Route path="quizzes/:id/grade" element={<FacultyQuizGrading />} />
                  <Route path="quizzes/:id/report" element={<FacultyQuizReport />} />
                  <Route path="question-bank" element={<FacultyQuizBank />} />
                  <Route path="profile" element={<FacultyProfile />} />
                </Route>
                <Route path="parent" element={<PortalSchoolGate />}>
                  <Route index element={<ParentOverview />} />
                  <Route path="children" element={<ParentChildren />} />
                  <Route path="children/:studentId" element={<ParentChildDetail />} />
                  <Route
                    path="children/:studentId/results"
                    element={<ParentChildResults />}
                  />
                  <Route
                    path="children/:studentId/quizzes"
                    element={<ParentChildQuizzes />}
                  />
                  <Route
                    path="children/:studentId/report-cards"
                    element={<ParentChildReportCards />}
                  />
                  <Route
                    path="children/:studentId/fees"
                    element={<ParentChildFees />}
                  />
                  <Route
                    path="children/:studentId/profile"
                    element={<ParentChildProfile />}
                  />
                  <Route path="profile" element={<ParentProfile />} />
                </Route>
                <Route path="student" element={<PortalSchoolGate />}>
                  <Route index element={<StudentOverview />} />
                  <Route path="profile" element={<StudentProfile />} />
                  <Route path="academics" element={<StudentAcademics />} />
                  <Route path="examinations" element={<StudentExaminations />} />
                  <Route path="quizzes" element={<StudentQuizzes />} />
                  <Route path="quizzes/:id" element={<StudentQuizAttempt />} />
                  <Route path="results" element={<StudentResults />} />
                  <Route path="report-cards" element={<StudentReportCards />} />
                  <Route path="fees" element={<StudentFees />} />
                </Route>
                <Route path="portals/librarian" element={<PortalSchoolGate />}>
                  <Route index element={<LibrarianPortal />} />
                </Route>
                <Route path="portals/driver" element={<PortalSchoolGate />}>
                  <Route index element={<DriverPortal />} />
                </Route>
                <Route path="account" element={<Account />} />
                <Route path="billing" element={<Billing />} />
                <Route path="billing/custom-quote" element={<CustomQuote />} />
              </Route>
              <Route
                path="/app/platform"
                element={
                  <RequireAuth>
                    <AppErrorBoundary>
                      <PlatformShell />
                    </AppErrorBoundary>
                  </RequireAuth>
                }
              >
                <Route index element={<Navigate to="overview" replace />} />
                <Route path="overview" element={<PlatformOverview />} />
                <Route path="organizations" element={<PlatformOrganizations />} />
                <Route
                  path="organizations/:organizationId"
                  element={<PlatformOrganizationDetail />}
                />
                <Route path="schools" element={<PlatformSchools />} />
                <Route
                  path="schools/:schoolId"
                  element={<PlatformSchoolDetail />}
                />
                <Route path="users" element={<PlatformUsers />} />
                <Route path="memberships" element={<PlatformMemberships />} />
                <Route path="roles" element={<PlatformRoles />} />
                <Route path="leads" element={<PlatformLeads />} />
                <Route path="leads/:id" element={<PlatformLeadDetail />} />
                <Route
                  path="subscriptions"
                  element={<PlatformSubscriptions />}
                />
                <Route path="support" element={<PlatformSupport />} />
                <Route path="health" element={<PlatformHealth />} />
                <Route path="audit-logs" element={<PlatformAuditLogs />} />
                <Route path="quotations" element={<PlatformQuotations />} />
                <Route
                  path="print-requests"
                  element={<PlatformPrintRequests />}
                />
                <Route
                  path="settings/payment-gateway"
                  element={<PlatformPaymentGateway />}
                />
                <Route path="settings" element={<PlatformSettings />} />
              </Route>
              <Route
                path="/app/select-school"
                element={
                  <RequireAuth>
                    <AppErrorBoundary>
                      <SelectSchool />
                    </AppErrorBoundary>
                  </RequireAuth>
                }
              />
              <Route
                path="/app/access-denied"
                element={
                  <RequireAuth>
                    <AppErrorBoundary>
                      <AccessDenied />
                    </AppErrorBoundary>
                  </RequireAuth>
                }
              />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <Toaster />
      </ConvexAuthProvider>
    </RootErrorBoundary>
  </StrictMode>,
);
