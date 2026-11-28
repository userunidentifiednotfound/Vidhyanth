// Convex Auth configuration. The email OTP and anonymous providers are kept
// from the starter project; Phase 2 adds email + password sign-in.
// Password handling lives in ./auth/password.ts.

import { convexAuth } from "@convex-dev/auth/server";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import { emailOtp } from "./auth/emailOtp";
import { passwordProvider } from "./auth/password";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [passwordProvider, emailOtp, Anonymous],
});
