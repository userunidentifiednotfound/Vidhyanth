import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { fieldErrorsOf } from "@/lib/errors";
import { useState } from "react";
import { toast } from "sonner";
import {
  dayParts,
  errorText,
  FieldError,
  formatDayRange,
  fromDateInput,
  PageLoading,
  PermissionNotice,
  StatusPill,
  toDateInput,
  useSchoolContext,
} from "./shared";

type CalendarData = FunctionReturnType<typeof api.academics.calendarEvents>;
type EventRow = CalendarData["events"][number];

const CATEGORIES = [
  { value: "holiday", label: "Holiday" },
  { value: "term", label: "Term date" },
  { value: "event", label: "School event" },
  { value: "closure", label: "Closure" },
  { value: "exam", label: "Examination period" },
];

function todayStart(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export default function SchoolCalendar() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("all");
  const [branchChoice, setBranchChoice] = useState("");
  const [status, setStatus] = useState("all");
  const [upcomingOnly, setUpcomingOnly] = useState(false);
  const [formState, setFormState] = useState<
    { mode: "create" } | { mode: "edit"; id: Id<"schoolEvents"> } | null
  >(null);

  const data = useQuery(
    api.academics.calendarEvents,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          search: term.trim() || undefined,
          category,
          status,
          ...(branchChoice ? { branchId: branchChoice as Id<"branches"> } : {}),
          ...(upcomingOnly ? { from: todayStart() } : {}),
        }
      : "skip",
  );

  if (!can("calendar.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Institutional calendar</p>
            <h1 className="page-title">School calendar.</h1>
          </div>
        </header>
        <PermissionNotice action="view the school calendar" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading calendar…" />;
  }

  const editing =
    formState?.mode === "edit"
      ? data.events.find((event) => event.id === formState.id) ?? null
      : null;

  const groups = new Map<string, EventRow[]>();
  for (const event of data.events) {
    const key = new Date(event.startDate).toLocaleDateString("en-IN", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    const list = groups.get(key) ?? [];
    list.push(event);
    groups.set(key, list);
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Institutional calendar</p>
          <h1 className="page-title">The shape of the school year.</h1>
          <p className="page-lead">
            Holidays, closures, term boundaries and school events. Examination
            entries are placeholders here; detailed exam scheduling belongs to a
            later phase.
          </p>
        </div>
        {data.canManage ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() =>
                setFormState((current) =>
                  current?.mode === "create" ? null : { mode: "create" },
                )
              }
              aria-expanded={formState?.mode === "create"}
            >
              {formState?.mode === "create" ? "Close form" : "Add event"}
            </button>
          </div>
        ) : null}
      </header>

      {formState?.mode === "create" && data.canManage ? (
        <EventForm
          mode="create"
          organizationId={organizationId!}
          schoolId={schoolId!}
          branches={data.branches}
          initial={null}
          onDone={() => setFormState(null)}
        />
      ) : null}

      {formState?.mode === "edit" && editing && data.canManage ? (
        <EventForm
          key={editing.updatedAt}
          mode="edit"
          organizationId={organizationId!}
          schoolId={schoolId!}
          branches={data.branches}
          initial={editing}
          onDone={() => setFormState(null)}
        />
      ) : null}

      {!data.canManage ? (
        <PermissionNotice action="edit the school calendar" />
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search events…"
          aria-label="Search calendar events"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
        <select
          className="table-filter"
          aria-label="Filter by category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="all">All categories</option>
          {CATEGORIES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by branch"
          value={branchChoice}
          onChange={(event) => setBranchChoice(event.target.value)}
        >
          <option value="">All locations</option>
          {data.branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          aria-label="Filter by event status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="scheduled">Scheduled</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <label className="check-inline">
          <input
            type="checkbox"
            checked={upcomingOnly}
            onChange={(event) => setUpcomingOnly(event.target.checked)}
          />
          Upcoming only
        </label>
      </div>

      {data.events.length === 0 ? (
        <div className="empty-state">
          <h2>
            {term || category !== "all" || branchChoice || status !== "all"
              ? "No events match these filters"
              : "The calendar is empty"}
          </h2>
          <p>
            {term || category !== "all" || branchChoice || status !== "all"
              ? "Clear the filters to see the full calendar."
              : "Add term dates, holidays and closures so staff share one source of truth."}
          </p>
          {data.canManage && !term && category === "all" ? (
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setFormState({ mode: "create" })}
              >
                Add the first event
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="calendar-groups">
          {Array.from(groups.entries()).map(([month, events]) => (
            <section
              key={month}
              className="panel calendar-group"
              aria-labelledby={`month-${month}`}
            >
              <div className="panel-head">
                <div>
                  <h2 className="panel-title calendar-month" id={`month-${month}`}>
                    {month}
                  </h2>
                  <p className="panel-sub">
                    {events.length} entr{events.length === 1 ? "y" : "ies"}
                  </p>
                </div>
              </div>

              <ul className="calendar-list">
                {events.map((event) => {
                  const parts = dayParts(event.startDate);
                  const categoryLabel =
                    CATEGORIES.find((entry) => entry.value === event.category)
                      ?.label ?? event.category;
                  return (
                    <li
                      key={event.id}
                      className={`calendar-row${event.status === "cancelled" ? " is-cancelled" : ""}`}
                    >
                      <span className="calendar-date" aria-hidden="true">
                        <span className="calendar-day">{parts.day}</span>
                        <span className="calendar-mon">{parts.month}</span>
                      </span>
                      <div className="calendar-body">
                        <div className="calendar-title-row">
                          <h3>{event.title}</h3>
                          <span className="chip chip--muted">
                            {categoryLabel}
                          </span>
                          <StatusPill status={event.status} />
                        </div>
                        <p className="calendar-meta">
                          {formatDayRange(event.startDate, event.endDate)}
                          {event.branchName ? ` · ${event.branchName}` : " · All locations"}
                        </p>
                        {event.description ? (
                          <p className="calendar-description">
                            {event.description}
                          </p>
                        ) : null}
                      </div>
                      {data.canManage ? (
                        <div className="calendar-actions">
                          <button
                            type="button"
                            className="table-action"
                            onClick={() =>
                              setFormState({ mode: "edit", id: event.id })
                            }
                          >
                            Edit
                          </button>
                          <EventStatusAction
                            organizationId={organizationId!}
                            schoolId={schoolId!}
                            eventId={event.id}
                            status={event.status}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <p className="muted-small" style={{ marginTop: "1.5rem" }}>
        Calendar entries are informational. They do not generate timetables,
        attendance rules or examination schedules.
      </p>
    </>
  );
}

function EventStatusAction({
  organizationId,
  schoolId,
  eventId,
  status,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  eventId: Id<"schoolEvents">;
  status: "scheduled" | "cancelled";
}) {
  const setStatus = useMutation(api.academics.setCalendarEventStatus);
  const [busy, setBusy] = useState(false);
  const next = status === "scheduled" ? "cancelled" : "scheduled";

  return (
    <button
      type="button"
      className="table-action"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await setStatus({ organizationId, schoolId, eventId, status: next });
          toast.success(
            next === "cancelled" ? "Event cancelled." : "Event restored.",
          );
        } catch (error) {
          toast.error(errorText(error, "The event status was not changed."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Working…" : status === "scheduled" ? "Cancel" : "Restore"}
    </button>
  );
}

function EventForm({
  mode,
  organizationId,
  schoolId,
  branches,
  initial,
  onDone,
}: {
  mode: "create" | "edit";
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  branches: CalendarData["branches"];
  initial: EventRow | null;
  onDone: () => void;
}) {
  const createEvent = useMutation(api.academics.createCalendarEvent);
  const updateEvent = useMutation(api.academics.updateCalendarEvent);
  const [form, setForm] = useState({
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    category: initial?.category ?? "event",
    startDate: toDateInput(initial?.startDate),
    endDate: toDateInput(initial?.endDate),
    branchId: initial?.branchId ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  function set(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const clientErrors: Record<string, string> = {};
    if (form.title.trim().length < 2) clientErrors.title = "Enter an event title.";
    const start = fromDateInput(form.startDate);
    const end = fromDateInput(form.endDate);
    if (!start || !end) {
      clientErrors.startDate = "Choose both a start and end date.";
    } else if (end < start) {
      clientErrors.startDate = "The end date cannot be before the start date.";
    }
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      const payload = {
        organizationId,
        schoolId,
        title: form.title,
        description: form.description,
        category: form.category,
        startDate: start!,
        endDate: end!,
        branchId: form.branchId ? (form.branchId as Id<"branches">) : null,
      };
      if (mode === "create") {
        await createEvent(payload);
        toast.success("Calendar event added.");
      } else if (initial) {
        await updateEvent({ ...payload, eventId: initial.id });
        toast.success("Calendar event updated.");
      }
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The event was not saved."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">
            {mode === "create" ? "New calendar entry" : "Edit calendar entry"}
          </h2>
          <p className="panel-sub">
            Entries can span a single day or a range. Branch scope is optional.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <div className="field field--full">
          <label htmlFor="event-title">
            Title <span className="required">*</span>
          </label>
          <input
            id="event-title"
            value={form.title}
            onChange={(event) => set("title", event.target.value)}
            placeholder="Diwali holiday"
            aria-invalid={Boolean(errors.title)}
          />
          <FieldError message={errors.title} />
        </div>
        <div className="field">
          <label htmlFor="event-category">Category</label>
          <select
            id="event-category"
            value={form.category}
            onChange={(event) => set("category", event.target.value)}
            aria-invalid={Boolean(errors.category)}
          >
            {CATEGORIES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <FieldError message={errors.category} />
        </div>
        <div className="field">
          <label htmlFor="event-branch">Location</label>
          <select
            id="event-branch"
            value={form.branchId}
            onChange={(event) => set("branchId", event.target.value)}
          >
            <option value="">All locations</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="event-start">
            Start date <span className="required">*</span>
          </label>
          <input
            id="event-start"
            type="date"
            value={form.startDate}
            onChange={(event) => set("startDate", event.target.value)}
            aria-invalid={Boolean(errors.startDate)}
          />
          <FieldError message={errors.startDate} />
        </div>
        <div className="field">
          <label htmlFor="event-end">
            End date <span className="required">*</span>
          </label>
          <input
            id="event-end"
            type="date"
            value={form.endDate}
            onChange={(event) => set("endDate", event.target.value)}
            aria-invalid={Boolean(errors.endDate)}
          />
          <FieldError message={errors.endDate} />
        </div>
        <div className="field field--full">
          <label htmlFor="event-description">Description</label>
          <textarea
            id="event-description"
            rows={3}
            value={form.description}
            onChange={(event) => set("description", event.target.value)}
            placeholder="Optional details for staff and families"
          />
        </div>
      </div>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? "Saving" : mode === "create" ? "Add event" : "Save event"}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={onDone}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
