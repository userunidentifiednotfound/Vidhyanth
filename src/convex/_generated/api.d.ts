/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as academicPeriods from "../academicPeriods.js";
import type * as academics from "../academics.js";
import type * as account from "../account.js";
import type * as accountState from "../accountState.js";
import type * as admissions from "../admissions.js";
import type * as attendance from "../attendance.js";
import type * as auditLogs from "../auditLogs.js";
import type * as auth from "../auth.js";
import type * as auth_emailOtp from "../auth/emailOtp.js";
import type * as auth_password from "../auth/password.js";
import type * as billing from "../billing.js";
import type * as bootstrap from "../bootstrap.js";
import type * as branding from "../branding.js";
import type * as demoRequests from "../demoRequests.js";
import type * as email from "../email.js";
import type * as enrollments from "../enrollments.js";
import type * as essl from "../essl.js";
import type * as examinations from "../examinations.js";
import type * as facultyAssignments from "../facultyAssignments.js";
import type * as finance from "../finance.js";
import type * as foundation from "../foundation.js";
import type * as hr from "../hr.js";
import type * as http from "../http.js";
import type * as idCards from "../idCards.js";
import type * as invitationActions from "../invitationActions.js";
import type * as invitations from "../invitations.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_authz from "../lib/authz.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_paymentCrypto from "../lib/paymentCrypto.js";
import type * as lib_provision from "../lib/provision.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_razorpay from "../lib/razorpay.js";
import type * as lib_rbacSeed from "../lib/rbacSeed.js";
import type * as lib_school from "../lib/school.js";
import type * as lib_scope from "../lib/scope.js";
import type * as lib_settings from "../lib/settings.js";
import type * as lib_students from "../lib/students.js";
import type * as lib_subscription from "../lib/subscription.js";
import type * as lib_tokens from "../lib/tokens.js";
import type * as library from "../library.js";
import type * as members from "../members.js";
import type * as organizations from "../organizations.js";
import type * as paymentActions from "../paymentActions.js";
import type * as paymentInternal from "../paymentInternal.js";
import type * as paymentWebhooks from "../paymentWebhooks.js";
import type * as payments from "../payments.js";
import type * as platform from "../platform.js";
import type * as portalActions from "../portalActions.js";
import type * as portals from "../portals.js";
import type * as quizzes from "../quizzes.js";
import type * as quotations from "../quotations.js";
import type * as rbac from "../rbac.js";
import type * as rooms from "../rooms.js";
import type * as school from "../school.js";
import type * as security from "../security.js";
import type * as students from "../students.js";
import type * as tenancy from "../tenancy.js";
import type * as timetable from "../timetable.js";
import type * as transport from "../transport.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  academicPeriods: typeof academicPeriods;
  academics: typeof academics;
  account: typeof account;
  accountState: typeof accountState;
  admissions: typeof admissions;
  attendance: typeof attendance;
  auditLogs: typeof auditLogs;
  auth: typeof auth;
  "auth/emailOtp": typeof auth_emailOtp;
  "auth/password": typeof auth_password;
  billing: typeof billing;
  bootstrap: typeof bootstrap;
  branding: typeof branding;
  demoRequests: typeof demoRequests;
  email: typeof email;
  enrollments: typeof enrollments;
  essl: typeof essl;
  examinations: typeof examinations;
  facultyAssignments: typeof facultyAssignments;
  finance: typeof finance;
  foundation: typeof foundation;
  hr: typeof hr;
  http: typeof http;
  idCards: typeof idCards;
  invitationActions: typeof invitationActions;
  invitations: typeof invitations;
  "lib/audit": typeof lib_audit;
  "lib/authz": typeof lib_authz;
  "lib/errors": typeof lib_errors;
  "lib/paymentCrypto": typeof lib_paymentCrypto;
  "lib/provision": typeof lib_provision;
  "lib/rateLimit": typeof lib_rateLimit;
  "lib/razorpay": typeof lib_razorpay;
  "lib/rbacSeed": typeof lib_rbacSeed;
  "lib/school": typeof lib_school;
  "lib/scope": typeof lib_scope;
  "lib/settings": typeof lib_settings;
  "lib/students": typeof lib_students;
  "lib/subscription": typeof lib_subscription;
  "lib/tokens": typeof lib_tokens;
  library: typeof library;
  members: typeof members;
  organizations: typeof organizations;
  paymentActions: typeof paymentActions;
  paymentInternal: typeof paymentInternal;
  paymentWebhooks: typeof paymentWebhooks;
  payments: typeof payments;
  platform: typeof platform;
  portalActions: typeof portalActions;
  portals: typeof portals;
  quizzes: typeof quizzes;
  quotations: typeof quotations;
  rbac: typeof rbac;
  rooms: typeof rooms;
  school: typeof school;
  security: typeof security;
  students: typeof students;
  tenancy: typeof tenancy;
  timetable: typeof timetable;
  transport: typeof transport;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
