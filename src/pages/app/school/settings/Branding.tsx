import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];

export default function SchoolBranding() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.branding.schoolBrandingSettings,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("school.branding.manage")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">School settings</p>
            <h1 className="page-title">Branding.</h1>
          </div>
        </header>
        <PermissionNotice action="manage school branding" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading branding…" />;
  }

  return (
    <BrandingForm
      organizationId={organizationId}
      schoolId={schoolId}
      data={data}
    />
  );
}

function BrandingForm({
  organizationId,
  schoolId,
  data,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  data: {
    schoolName: string;
    displayName: string;
    displayNameOverride: string | null;
    shortName: string | null;
    shortNameOverride: string | null;
    primaryColor: string;
    secondaryColor: string;
    welcomeMessage: string | null;
    welcomeMessageOverride: string | null;
    taglineOverride: string | null;
    contactEmailOverride: string | null;
    contactPhoneOverride: string | null;
    addressLineOverride: string | null;
    logoUrl: string | null;
    hasLogo: boolean;
    hasFavicon: boolean;
  };
}) {
  const update = useMutation(api.branding.updateSchoolBranding);
  const generateUploadUrl = useMutation(api.branding.generateLogoUploadUrl);
  const setLogo = useMutation(api.branding.setSchoolLogo);
  const removeLogo = useMutation(api.branding.removeSchoolLogo);

  const [displayName, setDisplayName] = useState(data.displayNameOverride ?? "");
  const [shortName, setShortName] = useState(data.shortNameOverride ?? "");
  const [primaryColor, setPrimaryColor] = useState(data.primaryColor);
  const [secondaryColor, setSecondaryColor] = useState(data.secondaryColor);
  const [welcomeMessage, setWelcomeMessage] = useState(
    data.welcomeMessageOverride ?? "",
  );
  const [tagline, setTagline] = useState(data.taglineOverride ?? "");
  const [contactEmail, setContactEmail] = useState(data.contactEmailOverride ?? "");
  const [contactPhone, setContactPhone] = useState(data.contactPhoneOverride ?? "");
  const [addressLine, setAddressLine] = useState(data.addressLineOverride ?? "");
  const [busy, setBusy] = useState<"save" | "logo" | "remove" | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function save() {
    setBusy("save");
    setError(undefined);
    setFieldErrors({});
    try {
      await update({
        organizationId,
        schoolId,
        displayName,
        shortName,
        primaryColor,
        secondaryColor,
        welcomeMessage,
        tagline,
        contactEmail,
        contactPhone,
        addressLine,
      });
      toast.success("Branding saved.");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "Branding was not saved."));
    } finally {
      setBusy(null);
    }
  }

  async function uploadImage(file: File, kind: "logo" | "favicon") {
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error("Use a PNG, JPEG or WebP image. SVG files are not accepted.");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error("Images must be 2 MB or smaller.");
      return;
    }
    setBusy("logo");
    setError(undefined);
    try {
      const { uploadUrl } = await generateUploadUrl({ organizationId, schoolId });
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!response.ok) throw new Error("The upload failed.");
      const { storageId } = (await response.json()) as { storageId: string };
      await setLogo({
        organizationId,
        schoolId,
        storageId: storageId as Id<"_storage">,
        kind,
      });
      toast.success(kind === "logo" ? "Logo updated." : "Favicon updated.");
    } catch (caught) {
      setError(errorText(caught, "The image was not accepted."));
    } finally {
      setBusy(null);
    }
  }

  async function clearLogo() {
    setBusy("remove");
    try {
      await removeLogo({ organizationId, schoolId, kind: "logo" });
      toast.success("Logo removed. The school name is shown instead.");
    } catch (caught) {
      setError(errorText(caught, "The logo was not removed."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">School settings</p>
          <h1 className="page-title">Branding.</h1>
          <p className="page-lead">
            Logo, colours and welcome message shown on this school's login and
            portal pages. Platform administration keeps Vidhyanth branding.
          </p>
        </div>
      </header>

      <div className="split">
        <section className="panel" aria-label="Branding details">
          <div className="form-grid">
            <div className="field">
              <label htmlFor="brand-display-name">Display name</label>
              <input
                id="brand-display-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder={data.schoolName}
                maxLength={80}
                aria-invalid={Boolean(fieldErrors.displayName)}
              />
              <FieldError message={fieldErrors.displayName} />
            </div>
            <div className="field">
              <label htmlFor="brand-short-name">Short name</label>
              <input
                id="brand-short-name"
                value={shortName}
                onChange={(event) => setShortName(event.target.value)}
                maxLength={24}
                placeholder="RPS"
              />
            </div>
            <div className="field">
              <label htmlFor="brand-primary">Primary colour</label>
              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                <input
                  id="brand-primary"
                  type="color"
                  value={primaryColor}
                  onChange={(event) => setPrimaryColor(event.target.value)}
                  style={{ width: "3rem", padding: 0, height: "2.5rem" }}
                />
                <input
                  value={primaryColor}
                  onChange={(event) => setPrimaryColor(event.target.value)}
                  maxLength={7}
                  aria-invalid={Boolean(fieldErrors.primaryColor)}
                />
              </div>
              <FieldError message={fieldErrors.primaryColor} />
            </div>
            <div className="field">
              <label htmlFor="brand-secondary">Secondary colour</label>
              <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                <input
                  id="brand-secondary"
                  type="color"
                  value={secondaryColor}
                  onChange={(event) => setSecondaryColor(event.target.value)}
                  style={{ width: "3rem", padding: 0, height: "2.5rem" }}
                />
                <input
                  value={secondaryColor}
                  onChange={(event) => setSecondaryColor(event.target.value)}
                  maxLength={7}
                  aria-invalid={Boolean(fieldErrors.secondaryColor)}
                />
              </div>
              <FieldError message={fieldErrors.secondaryColor} />
            </div>
            <div className="field">
              <label htmlFor="brand-welcome">Login welcome message</label>
              <input
                id="brand-welcome"
                value={welcomeMessage}
                onChange={(event) => setWelcomeMessage(event.target.value)}
                placeholder="Welcome back to Riverside Public School"
                maxLength={200}
              />
            </div>
            <div className="field">
              <label htmlFor="brand-tagline">Tagline</label>
              <input
                id="brand-tagline"
                value={tagline}
                onChange={(event) => setTagline(event.target.value)}
                maxLength={120}
              />
            </div>
            <div className="field">
              <label htmlFor="brand-email">Contact email</label>
              <input
                id="brand-email"
                value={contactEmail}
                onChange={(event) => setContactEmail(event.target.value)}
                maxLength={160}
                aria-invalid={Boolean(fieldErrors.contactEmail)}
              />
              <FieldError message={fieldErrors.contactEmail} />
            </div>
            <div className="field">
              <label htmlFor="brand-phone">Contact phone</label>
              <input
                id="brand-phone"
                value={contactPhone}
                onChange={(event) => setContactPhone(event.target.value)}
                maxLength={32}
                aria-invalid={Boolean(fieldErrors.contactPhone)}
              />
              <FieldError message={fieldErrors.contactPhone} />
            </div>
            <div className="field">
              <label htmlFor="brand-address">Address line</label>
              <input
                id="brand-address"
                value={addressLine}
                onChange={(event) => setAddressLine(event.target.value)}
                maxLength={200}
              />
            </div>
          </div>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="actions-row">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={save}
              disabled={busy !== null}
            >
              {busy === "save" ? "Saving…" : "Save branding"}
            </button>
          </div>
        </section>

        <section className="panel" aria-label="Preview">
          <h2 className="panel-title">Login preview</h2>
          <div
            className="brand-preview"
            style={{
              borderTop: `4px solid ${primaryColor}`,
              padding: "1.5rem",
              borderRadius: "12px",
              background: "var(--surface, #fff)",
            }}
          >
            {data.logoUrl ? (
              <img
                src={data.logoUrl}
                alt={`${displayName || data.schoolName} logo`}
                style={{ maxHeight: "64px", maxWidth: "160px", objectFit: "contain" }}
              />
            ) : (
              <div
                style={{
                  width: "56px",
                  height: "56px",
                  borderRadius: "12px",
                  background: primaryColor,
                  color: "#fff",
                  display: "grid",
                  placeItems: "center",
                  fontWeight: 700,
                }}
                aria-hidden="true"
              >
                {(displayName || data.schoolName).slice(0, 1).toUpperCase()}
              </div>
            )}
            <h3 style={{ marginTop: "1rem" }}>{displayName || data.schoolName}</h3>
            {tagline ? <p className="cell-sub">{tagline}</p> : null}
            <p className="cell-sub">
              {welcomeMessage || `Sign in to continue to ${data.schoolName}.`}
            </p>
            <button
              type="button"
              style={{
                background: primaryColor,
                color: "#fff",
                border: "none",
                padding: "0.6rem 1.2rem",
                borderRadius: "8px",
                marginTop: "0.75rem",
              }}
              disabled
            >
              Sign in
            </button>
            {contactEmail || contactPhone ? (
              <p className="cell-sub" style={{ marginTop: "1rem" }}>
                {[contactPhone, contactEmail].filter(Boolean).join(" · ")}
              </p>
            ) : null}
          </div>

          <h2 className="panel-title" style={{ marginTop: "1.5rem" }}>
            Logo
          </h2>
          <p className="cell-sub">
            PNG, JPEG or WebP, up to 2 MB. SVG uploads are rejected. The image is
            validated on the server and served only through this school's public
            logo route.
          </p>
          <div className="actions-row">
            <label className="btn btn--secondary btn--sm" style={{ cursor: "pointer" }}>
              {busy === "logo" ? "Uploading…" : data.hasLogo ? "Replace logo" : "Upload logo"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: "none" }}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void uploadImage(file, "logo");
                  event.target.value = "";
                }}
                disabled={busy !== null}
              />
            </label>
            {data.hasLogo ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={clearLogo}
                disabled={busy !== null}
              >
                Remove logo
              </button>
            ) : null}
          </div>
        </section>
      </div>
    </>
  );
}
