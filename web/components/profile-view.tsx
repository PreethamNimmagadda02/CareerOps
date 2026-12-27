"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  FileText,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from "lucide-react";
import Link from "next/link";

import { AiNote } from "@/components/ai-note";
import { AlertsSwitch } from "@/components/alerts-switch";
import { ProfileNav } from "@/components/profile-nav";
import { SalaryFields } from "@/components/salary-fields";
import { SavingFieldset } from "@/components/saving-fieldset";
import { Button, buttonVariants } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { WorkCountriesField, WorkLanguagesField } from "@/components/work-rights-fields";
import { YourData } from "@/components/your-data";
import { LOCATIONS_HINT, TITLES_HINT } from "@/lib/matching-hints";
import { isComposing } from "@/lib/ime";
import { placeError } from "@/lib/matching-save";
import { countryList, languageList, visaList, yearList } from "@/lib/options/built-in";
import { searchKey } from "@/lib/options/match";
import { skillGroupOf } from "@/lib/options/skill-headings";
import { hasDetails, type ResumeMode } from "@/lib/resume-merge";
import type { OptionSource } from "@/lib/options/use-options";
import { openRolesAndPlaces, preferencesSave, removedJobsNote } from "@/lib/preferences-save";
import { SECTION_NAV, sectionForHash } from "@/lib/profile-sections";
import { salaryDraft, salaryText, type SalaryDraft } from "@/lib/salary";
import { withTyped } from "@/lib/typed-chips";
import { cn } from "@/lib/utils";
import { prefillLanguages, savedWorkCountries, workCountrySources, type WorkLanguage } from "@/lib/work-rights-options";
import { formatDay, localTimeZone } from "../../src/lib/dates";
import type { Profile } from "../../src/lib/profile-store";
import { profileCountry, profileCurrency } from "../../src/lib/user-locale";

// ── Types ──────────────────────────────────────────────────────────────────────

interface UserData {
  id: string; name: string | null; email: string | null;
  image: string | null; resumeKey: string | null; resumeUpdatedAt: string | null;
  alertsEnabled: boolean;
}

interface MatchingData {
  role_domains?: string[];
  role_nouns?: string[];
  include_titles?: string[];
  exclude_titles?: string[];
  strong_titles?: string[];
  seniority_exclusions?: string[];
  preferred_locations?: string[];
  remote_ok?: boolean;
  eligible_locations?: string[];
}

interface ProfileData {
  candidate?: { full_name?: string; email?: string; phone?: string; location?: string; linkedin?: string; portfolio_url?: string; languages?: Array<{ name: string; level?: string }> };
  target_roles?: { primary?: string[]; avoid?: string[] };
  narrative?: { headline?: string; exit_story?: string; };
  compensation?: { target_range?: string; currency?: string; location_flexibility?: string; min_amount?: number; max_amount?: number; currency_code?: string; period?: "year" | "month" | "hour" };
  location?: { city?: string; country?: string; timezone?: string; visa_status?: string; onsite_availability?: string; work_countries?: string[] };
  matching?: MatchingData;
}

interface CvData {
  summary?: string;
  skills?: Array<{ category: string; items: string[] }>;
  experience?: Array<{ company: string; role: string; location: string; period: string; highlights: string[] }>;
  education?: Array<{ institution: string; degree: string; field: string; period: string; details: string }>;
  certifications?: Array<{ name: string; issuer: string; year: string }>;
  projects?: Array<{ name: string; description: string; url: string; highlights: string[] }>;
  languages?: Array<{ language: string; proficiency: string }>;
}

// ── Profile completeness ─────────────────────────────────────────────────────
//
// Lightweight client-side mirror of the server-side readiness checks
// (src/lib/profile-validation.ts). Kept intentionally simple — this only
// drives UI hints (progress bar, "what's missing" chips); the server remains
// the source of truth for whether a scan/evaluation is actually allowed to run.

function isFilled(s: string | undefined): boolean {
  return typeof s === "string" && s.trim().length > 0;
}

function hasRoleIndicator(m: MatchingData | undefined): boolean {
  return Boolean(m?.role_domains?.length || m?.role_nouns?.length || m?.include_titles?.length);
}

function hasLocationIndicator(m: MatchingData | undefined): boolean {
  // Remote counts as allowed until it is turned off, as in the server's check.
  return Boolean(m?.preferred_locations?.length) || m?.remote_ok !== false;
}

interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

function buildChecklist(p: ProfileData, c: CvData, resumeKey: string | null): ChecklistItem[] {
  return [
    { id: "section-basics", label: "Upload your résumé", done: Boolean(resumeKey) },
    {
      id: "section-basics",
      label: "Personal info",
      done: isFilled(p.candidate?.full_name) && isFilled(p.candidate?.location),
    },
    {
      id: "section-career",
      label: "Career profile",
      done: isFilled(p.narrative?.headline),
    },
    {
      id: "section-preferences",
      label: "Job preferences",
      done: hasRoleIndicator(p.matching) && hasLocationIndicator(p.matching),
    },
    {
      // "Professional summary" lives inside the Career Profile card (it's the
      // same text as narrative.exit_story — see startCareer/onSave below).
      id: "section-career",
      label: "Professional summary",
      done: isFilled(c.summary) || (c.experience?.length ?? 0) > 0,
    },
    { id: "section-skills", label: "Skills", done: (c.skills?.length ?? 0) > 0 },
  ];
}

/** The dropdowns' lists that are the same for everyone (`/api/options`). */
const LIST = {
  titles: { list: "titles" },
  avoid: { list: "avoid" },
  companies: { list: "companies" },
  degrees: { list: "degrees" },
  fields: { list: "fields" },
  certificates: { list: "certificates" },
  issuers: { list: "issuers" },
  skills: { list: "skills" },
  skillGroups: { list: "skill-groups" },
} satisfies Record<string, OptionSource>;

/** The skills dropdown of one group: the kinds its heading names come first, or those it has. */
function skillsFor({ category, items }: SkillGroup): OptionSource {
  const group = skillGroupOf(category, items, isSpokenLanguage);
  return { ...LIST.skills, ...(group ? { group } : { like: items.slice(0, 20) }) };
}
const isSpokenLanguage = (item: string) =>
  languageList().some(({ value }) => searchKey(value) === searchKey(item));

// ── Primitives ─────────────────────────────────────────────────────────────────

function fmt(d: string | null | undefined) {
  if (!d) return "—";
  return formatDay(new Date(d), localTimeZone()) || "—";
}

/** Every single-line box on the page, and the salary boxes. */
const inputCls = "field h-10";
/** A box for a few lines of text. */
const areaCls = "field min-h-[4.5rem] resize-y leading-relaxed";
/** A panel arriving (`.enter` holds nothing once it has landed, so lists inside still stack). */
const arriveCls = "enter";
/** The place of an arriving part among its siblings. */
const step = (i: number) => ({ "--i": i }) as React.CSSProperties;

function Field({ label, value, editing, onChange, placeholder, multiline = false, type = "text", helpText, options }: {
  label: string; value: string; editing: boolean;
  onChange: (v: string) => void; placeholder?: string; multiline?: boolean; type?: string; helpText?: string;
  /** Gives the box a dropdown: what it lists, and how (see `Combobox`). */
  options?: { source: OptionSource; browse?: boolean; only?: string };
}) {
  const id = React.useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={editing ? id : undefined} className="label flex flex-wrap items-baseline gap-x-1.5">
        {label}
        {helpText && <span className="font-normal">{helpText}</span>}
      </label>
      {editing ? (
        multiline ? (
          <>
            <textarea id={id} rows={5} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder ?? label} className={cn(areaCls, "min-h-[7.5rem]")} />
            {/* The count has a row of its own under the box, so it never sits on the text. The
                row is always there, so the first letter typed moves nothing. */}
            <p className="h-4 text-right text-xs leading-4 text-muted-foreground">
              {value ? <><span className="num">{value.length}</span> chars</> : null}
            </p>
          </>
        ) : options ? (
          <Combobox {...options} id={id} value={value} onChange={onChange} placeholder={placeholder ?? label} className={inputCls} />
        ) : (
          <input id={id} type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder ?? label} className={inputCls} autoComplete="off" />
        )
      ) : (
        <p className={cn("break-words text-sm leading-6 text-foreground", multiline && "whitespace-pre-line")}>
          {value
            ? value.startsWith("http")
              ? <a href={value} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-primary hover:underline">
                <span className="min-w-0 break-all">{value}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              : value
            : <span className="text-muted-foreground">Not set — click Edit to add</span>}
        </p>
      )}
    </div>
  );
}

/** ChipsField — add / remove string tags in a text box, with a dropdown when it has a `source`. */
function ChipsField({ label, values, editing, onChange, placeholder, hint, source, typed }: {
  label: string; values: string[]; editing: boolean;
  onChange: (v: string[]) => void; placeholder?: string;
  /** Shown under the input while editing. */
  hint?: string;
  source?: OptionSource;
  /**
   * What is typed in the box but not added. The form keeps it, since a save adds it (`withTyped`).
   * `check` says why a text can't be added, and `problem` why the last save refused it.
   */
  typed: { text: string; onText: (text: string) => void; check?: (text: string) => string | null; problem?: string | null };
}) {
  // Why "Add" refused the text, until it changes.
  const [refused, setRefused] = React.useState<string | null>(null);
  const error = typed.problem ?? refused;
  const draft = typed.text;
  const setDraft = (text: string) => { typed.onText(text); setRefused(null); };

  const inputRef = React.useRef<HTMLInputElement>(null);
  const inputId = React.useId();
  const hintId = React.useId();
  const errorId = React.useId();

  React.useEffect(() => { if (!editing) setRefused(null); }, [editing]);

  function add(text: string) {
    const refusal = typed.check?.(text) ?? null;
    if (refusal) { setRefused(refusal); return; }
    onChange(withTyped(values, text));
    setDraft("");
  }

  const box = {
    id: inputId,
    value: draft,
    placeholder: placeholder ?? `Add ${label.toLowerCase()}…`,
    "aria-describedby": [hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined,
    "aria-invalid": error ? true : undefined,
    className: "field h-10 min-w-0 flex-1 aria-[invalid=true]:border-destructive",
  };

  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={editing ? inputId : undefined} className="label flex items-baseline gap-1.5">
        {label}
      </label>
      {(values.length > 0 || !editing) && (
        <div className="flex flex-wrap gap-1.5">
          {values.length === 0 && !editing && (
            <span className="text-sm leading-6 text-muted-foreground">No entries yet — click Edit to add</span>
          )}
          {values.map(v => (
            <span key={v} className="chip max-w-full">
              <span className="min-w-0 break-words">{v}</span>
              {editing && (
                <button type="button" onClick={() => onChange(values.filter(x => x !== v))} className="-mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive" aria-label={`Remove ${v}`}>
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {editing && (
        <div>
          <form onSubmit={e => { e.preventDefault(); add(draft); inputRef.current?.focus(); }} className="flex gap-2">
            {source
              ? <Combobox {...box} inputRef={inputRef} source={source} onChange={setDraft} adds={{ chosen: values, onAdd: add }} />
              : <input {...box} ref={inputRef} onChange={e => setDraft(e.target.value)} autoComplete="off" onKeyDown={e => {
                if (e.key !== "Enter" || isComposing(e)) return;
                e.preventDefault();
                add(draft);
              }} />}
            <Button type="submit" variant="outline" disabled={!draft.trim()} className="h-10">
              <Plus className="h-4 w-4" /> Add
            </Button>
          </form>
          {error && <p id={errorId} role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}
          {hint && <p id={hintId} className="mt-2 max-w-prose text-xs leading-relaxed text-muted-foreground">{hint}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * One part of the profile: a panel with its title, its Edit or Save and Cancel, and its fields.
 * Nothing in it is boxed again; groups and repeated entries are parted by space or a hairline.
 */
function Section({ id, title, editing, saving, onEdit, onSave, onCancel, error, children, description, long = false }: {
  id?: string; title: string; editing: boolean; saving: boolean;
  onEdit: () => void; onSave: () => void; onCancel: () => void; error?: string | null; children: React.ReactNode; description?: string;
  /** For a form taller than the screen: Save and Cancel are at its end too. */
  long?: boolean;
}) {
  const headingId = React.useId();
  const actions = (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" onClick={onSave} disabled={saving} className="min-w-[5rem]">
        {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
        {saving ? "Saving…" : "Save"}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
        Cancel
      </Button>
    </div>
  );
  return (
    <section id={id} aria-labelledby={headingId} className={cn("surface scroll-mt-28 p-5 sm:p-6", arriveCls)} style={step(1)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 py-1">
          <h2 id={headingId} className="h-section">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {!editing ? (
          <Button type="button" variant="outline" size="sm" onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" /> Edit
          </Button>
        ) : actions}
      </div>
      {error && (
        <div role="alert" className="notice-error mt-4 flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      <SavingFieldset saving={saving} className="mt-5">{children}</SavingFieldset>
      {long && editing && <div className="mt-6 border-t border-border/70 pt-5">{actions}</div>}
    </section>
  );
}

/** A group of fields inside a section, under its own small title. */
function Group({ title, missing = false, children }: {
  title: string; children: React.ReactNode;
  /** Whether a scan is still waiting for something in this group. */
  missing?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {missing && (
          <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium">
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-ctp-yellow" />
            Required for scans
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

// ── Repeated entries (a job, a degree, a project) ──────────────────────────────

/**
 * The entries of one list, parted by hairlines, or by space alone when `plain` (short entries
 * that a rule between each would stripe). Draws nothing for an empty list.
 */
function Entries({ plain = false, children }: { plain?: boolean; children: React.ReactNode }) {
  if (React.Children.count(children) === 0) return null;
  return (
    <div className={plain ? "space-y-5" : "divide-y divide-border/70 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0 [&>*]:py-5"}>
      {children}
    </div>
  );
}

function EntryCard({ editing, onRemove, children }: {
  editing: boolean; onRemove: () => void; children: React.ReactNode;
}) {
  return (
    <div>
      {children}
      {editing && (
        <div className="mt-3 flex justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={onRemove} className="hover:bg-destructive/10 hover:text-destructive">
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </Button>
        </div>
      )}
    </div>
  );
}

function AddButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick}>
      <Plus className="h-3.5 w-3.5" /> {label}
    </Button>
  );
}

/** The two lines under an entry's name, and its bullet points. */
const entryTitle = "text-sm font-semibold";
const entryMeta = "text-sm text-muted-foreground";
const entryBullets = "mt-2.5 list-disc space-y-1 pl-4 text-sm leading-relaxed marker:text-muted-foreground";

// ── Resume card ────────────────────────────────────────────────────────────────

function ResumeSection({ resumeKey, resumeUpdatedAt, hasDetails, onUploaded, onExtracted }: {
  resumeKey: string | null; resumeUpdatedAt: string | null;
  /** Something a résumé could replace is saved, so the user says whether it does. */
  hasDetails: boolean;
  onUploaded: (key: string, updatedAt: string) => void;
  onExtracted: (profile: ProfileData | null, cv: CvData | null, mode: ResumeMode) => void;
}) {
  const [uploading, setUploading] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [extracting, setExtracting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  // The uploaded file waits for the user to say whether it replaces their details.
  const [choosing, setChoosing] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const choiceRef = React.useRef<HTMLDivElement>(null);
  const headingId = React.useId();
  const choiceId = React.useId();
  React.useEffect(() => {
    if (choosing) choiceRef.current?.focus();
  }, [choosing]);

  /** Reads the stored résumé, asking first when there are details it could replace. */
  function readResume(details: boolean) {
    setError(null); setNotice(null);
    if (details) setChoosing(true);
    else void runExtract("fill");
  }

  async function runExtract(mode: ResumeMode) {
    setChoosing(false);
    setExtracting(true);
    setError(null);
    setNotice("Reading your résumé…");
    try {
      const res = await fetch("/api/profile/resume/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Extraction failed");
      onExtracted((data.profile ?? null) as ProfileData | null, (data.cv ?? null) as CvData | null, mode);
      setNotice(
        !data.changed
          ? "Nothing changed: your profile already has what this résumé says, or had no empty boxes for it."
          : mode === "replace"
            ? "Your details and CV now come from this résumé. Your job preferences are unchanged. Check each section."
            : "Filled the empty boxes from your résumé. Check each section.",
      );
    } catch (err) {
      setNotice(null);
      setError((err as Error).message);
    } finally {
      setExtracting(false);
    }
  }

  async function handleFile(file: File) {
    setError(null); setNotice(null); setChoosing(false); setUploading(true);
    try {
      const form = new FormData(); form.append("file", file);
      const res = await fetch("/api/profile/resume", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      onUploaded(data.resumeKey as string, data.resumeUpdatedAt as string);
      readResume(hasDetails);
    } catch (err) { setError((err as Error).message); }
    finally { setUploading(false); }
  }

  async function handleDelete() {
    if (!confirm("Remove your uploaded resume?")) return;
    setDeleting(true); setError(null); setNotice(null); setChoosing(false);
    try {
      const res = await fetch("/api/profile/resume", { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      onUploaded("", "");
    } catch (err) { setError((err as Error).message); }
    finally { setDeleting(false); }
  }

  const ext = resumeKey ? (resumeKey.split(".").pop() ?? "pdf") : "pdf";
  const busy = uploading || extracting;

  return (
    <section id="section-resume" aria-labelledby={headingId} className={cn("surface scroll-mt-28 space-y-4 p-5 sm:p-6", arriveCls)} style={step(2)}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="h-section">Resume / CV file</h2>
        {!resumeKey && <span className="chip">Start here</span>}
      </div>
      {error && <p role="alert" className="notice-error">{error}</p>}
      {notice && (
        <p className="notice flex items-center gap-2.5">
          {extracting && <Spinner className="h-3.5 w-3.5 shrink-0" />}
          {notice}
        </p>
      )}
      <div
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) void handleFile(f); }}
        onClick={() => inputRef.current?.click()}
        className={cn("relative flex cursor-pointer flex-col items-center gap-3 overflow-hidden rounded-xl border border-dashed px-6 py-8 text-center transition-[border-color,background-color] duration-150 ease-out",
          dragOver ? "border-primary bg-primary/5" : "border-input hover:border-primary/60 hover:bg-accent/40")}
      >
        {busy && (
          <div className="pointer-events-none absolute inset-0 animate-shimmer bg-[linear-gradient(115deg,transparent_30%,hsl(var(--primary)/0.14)_50%,transparent_70%)] bg-[length:220%_100%]" />
        )}
        <input ref={inputRef} type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = ""; }} />
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          {uploading ? <Spinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
        </span>
        <div>
          <p className="text-sm font-medium">{uploading ? "Uploading…" : "Click or drag to upload"}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">PDF · DOC · DOCX · Max 8 MB · auto-fills your profile</p>
        </div>
      </div>
      <AiNote />
      {resumeKey && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-border/70 pt-4">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">resume.{ext}</p>
              <p className="text-xs text-muted-foreground">Uploaded {fmt(resumeUpdatedAt)}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button type="button" variant="outline" size="sm" onClick={() => readResume(hasDetails)} disabled={busy || choosing}
              title="Read the résumé and put its details in your profile">
              {extracting ? <Spinner className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
              Auto-fill
            </Button>
            <a href="/api/profile/resume" download={`resume.${ext}`}
              className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "h-8 w-8")} title="Download" aria-label="Download">
              <Download className="h-4 w-4" />
            </a>
            <Button type="button" variant="ghost" size="icon" onClick={handleDelete} disabled={deleting || extracting}
              className="h-8 w-8 hover:bg-destructive/10 hover:text-destructive" title="Remove" aria-label="Remove">
              {deleting ? <Spinner className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      )}
      {resumeKey && choosing && (
        <div ref={choiceRef} role="group" aria-labelledby={choiceId} tabIndex={-1} className="notice animate-fade-in space-y-3 outline-none">
          <div className="space-y-1">
            <p id={choiceId} className="font-medium">Replace your details with this résumé?</p>
            <p className="text-muted-foreground">
              Your name, contact details, headline, summary and every CV section will change to what it says. A section it doesn&apos;t have, such as projects, will be emptied. Your job preferences stay as they are.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => void runExtract("replace")}>Replace my details</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void runExtract("fill")}>Only fill empty boxes</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(false)}>Not now</Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────────

type Experience = { company: string; role: string; location: string; period: string; highlights: string[] };
type SkillGroup = { category: string; items: string[] };
/** An entry being edited, with what is typed in its box of chips but not added yet. */
type Editing<T> = T & { typed?: string };
type Education = { institution: string; degree: string; field: string; period: string; details: string };
type Certification = { name: string; issuer: string; year: string };
type Project = { name: string; description: string; url: string; highlights: string[] };

// ── section edit states ────────────────────────────────────────────────────
type SectionKey =
  | "account" | "personal" | "career" | "preferences"
  | "experience" | "skills" | "education" | "projects" | "alerts";

const SECTION_LABEL: Record<SectionKey, string> = {
  account: "Account",
  personal: "Personal info",
  career: "Career profile",
  preferences: "Job preferences",
  experience: "Work experience",
  skills: "Skills",
  education: "Education & certifications",
  projects: "Projects",
  alerts: "Automatic matching",
};

export function ProfileView() {
  const toast = useToast();
  const [user, setUser] = React.useState<UserData | null>(null);
  const [profile, setProfile] = React.useState<ProfileData | null>(null);
  const [cv, setCv] = React.useState<CvData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [pageError, setPageError] = React.useState<string | null>(null);
  const [activeSection, setActiveSection] = React.useState<string>(SECTION_NAV[0].id);

  const [editing, setEditing] = React.useState<Partial<Record<SectionKey, boolean>>>({});
  const [saving, setSaving] = React.useState<Partial<Record<SectionKey, boolean>>>({});
  const [errors, setErrors] = React.useState<Partial<Record<SectionKey, string | null>>>({});
  // The box that stopped the last save, until it is edited or the section closes.
  const [problem, setProblem] = React.useState<{ box: string; error: string } | null>(null);
  const pageRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (problem) pageRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problem]);
  const editedBox = (...boxes: string[]) => setProblem(before => (before && boxes.includes(before.box) ? null : before));

  // ── draft states ───────────────────────────────────────────────────────────
  // personal
  const [draftFullName, setDraftFullName] = React.useState("");
  const [draftPhone, setDraftPhone] = React.useState("");
  const [draftLocation, setDraftLocation] = React.useState("");
  const [draftLinkedin, setDraftLinkedin] = React.useState("");
  const [draftPortfolio, setDraftPortfolio] = React.useState("");
  const [draftContactEmail, setDraftContactEmail] = React.useState("");
  // career
  const [draftHeadline, setDraftHeadline] = React.useState("");
  const [draftExitStory, setDraftExitStory] = React.useState("");
  // job preferences: right to work, languages, pay and time zone
  const [draftSalary, setDraftSalary] = React.useState<SalaryDraft>({ from: "", to: "", currency: "", period: "year" });
  // The amounts shown may be read from the old salary text, so they are saved only once changed.
  const [draftSalaryChanged, setDraftSalaryChanged] = React.useState(false);
  const [draftLocFlex, setDraftLocFlex] = React.useState("");
  const [draftTimezone, setDraftTimezone] = React.useState("");
  const [draftVisaStatus, setDraftVisaStatus] = React.useState("");
  const [draftCountry, setDraftCountry] = React.useState("");
  const [draftWorkCountries, setDraftWorkCountries] = React.useState<string[]>([]);
  const [draftWorkLanguages, setDraftWorkLanguages] = React.useState<WorkLanguage[]>([]);
  // Only a list the user changed is saved.
  const [draftWorkCountriesChanged, setDraftWorkCountriesChanged] = React.useState(false);
  const [draftWorkLanguagesChanged, setDraftWorkLanguagesChanged] = React.useState(false);
  // What is typed in the two chip boxes but not added; a save adds it.
  const [draftCountryText, setDraftCountryText] = React.useState("");
  const [draftLanguageText, setDraftLanguageText] = React.useState("");
  // job preferences: roles and places (drive the job-scan matchers — expanded via buildMatchingPrefs)
  const [draftTitles, setDraftTitles] = React.useState<string[]>([]);
  const [draftTitleText, setDraftTitleText] = React.useState("");
  const [draftAvoid, setDraftAvoid] = React.useState<string[]>([]);
  const [draftAvoidText, setDraftAvoidText] = React.useState("");
  const [draftPrefLocations, setDraftPrefLocations] = React.useState<string[]>([]);
  const [draftPrefText, setDraftPrefText] = React.useState("");
  const [draftRemoteOk, setDraftRemoteOk] = React.useState(true);
  // cv
  const [draftExperience, setDraftExperience] = React.useState<Array<Editing<Experience>>>([]);
  const [draftSkills, setDraftSkills] = React.useState<Array<Editing<SkillGroup>>>([]);
  const [draftEducation, setDraftEducation] = React.useState<Education[]>([]);
  const [draftCertifications, setDraftCertifications] = React.useState<Certification[]>([]);
  const [draftProjects, setDraftProjects] = React.useState<Array<Editing<Project>>>([]);

  // ── load ───────────────────────────────────────────────────────────────────

  const load = React.useCallback(async () => {
    setLoading(true); setPageError(null);
    try {
      const res = await fetch("/api/profile", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load");
      setUser(data.user as UserData);
      setProfile((data.profile as ProfileData | null) ?? null);
      setCv((data.cv as CvData | null) ?? null);
    } catch (err) { setPageError((err as Error).message); }
    finally { setLoading(false); }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  // Deep-link support (e.g. `/profile#section-data` from the privacy page) —
  // open directly on the linked section instead of always defaulting to the
  // first one.
  React.useEffect(() => {
    const id = sectionForHash(window.location.hash);
    if (id) setActiveSection(id);
  }, []);

  // Only one section is rendered at a time (tab-style navigation), so each
  // starts at the top of the page. `ProfileNav` keeps the active tab in view.
  React.useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [activeSection]);

  // ── save helper ────────────────────────────────────────────────────────────

  /** `quiet` leaves out the "Saved" toast, for a save that is one half of a form's save. */
  async function save(section: SectionKey, body: Record<string, unknown>, quiet = false) {
    setSaving(s => ({ ...s, [section]: true }));
    setErrors(e => ({ ...e, [section]: null }));
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setUser(data.user as UserData);
      setProfile((data.profile as ProfileData | null) ?? null);
      setCv((data.cv as CvData | null) ?? null);
      setEditing(e => ({ ...e, [section]: false }));
      // New job preferences delete the scanned jobs that no longer fit, so the save says how many.
      const removedNote = removedJobsNote(data.removedJobs);
      if (!quiet || removedNote) {
        toast.success("Saved", `${SECTION_LABEL[section]} updated.${removedNote}`);
      }
    } catch (err) {
      setErrors(e => ({ ...e, [section]: (err as Error).message }));
      toast.error("Couldn't save", (err as Error).message);
    } finally {
      setSaving(s => ({ ...s, [section]: false }));
    }
  }

  /** Shows a refused save's error in its box, in place of the section's last one. */
  function refuse(section: SectionKey, refusal: { box: string; error: string }) {
    setErrors(e => ({ ...e, [section]: null }));
    setProblem(refusal);
  }

  function startEdit(section: SectionKey) {
    setProblem(null);
    setErrors(e => ({ ...e, [section]: null }));
    setEditing(e => ({ ...e, [section]: true }));
  }
  function cancelEdit(section: SectionKey) {
    setProblem(null);
    setErrors(e => ({ ...e, [section]: null }));
    setEditing(e => ({ ...e, [section]: false }));
  }

  // ── section start helpers (populate drafts) ────────────────────────────────

  function startAccount() {
    startEdit("account");
  }
  function startPersonal() {
    const c = profile?.candidate ?? {};
    setDraftFullName(c.full_name ?? ""); setDraftPhone(c.phone ?? "");
    setDraftLocation(c.location ?? ""); setDraftLinkedin(c.linkedin ?? "");
    setDraftPortfolio(c.portfolio_url ?? "");
    setDraftContactEmail(c.email ?? "");
    startEdit("personal");
  }
  function startCareer() {
    const n = profile?.narrative ?? {};
    setDraftHeadline(n.headline ?? "");
    // "Professional summary" is shared with cv.summary (see onSave below) —
    // fall back to it so a summary written before this merge isn't hidden.
    setDraftExitStory(n.exit_story || cv?.summary || "");
    startEdit("career");
  }
  function startPreferences() {
    const roles = openRolesAndPlaces(profile?.matching);
    setDraftTitles(roles.titles); setDraftAvoid(roles.avoid); setDraftRemoteOk(roles.remoteOk);
    setDraftTitleText(""); setDraftAvoidText("");
    setDraftPrefLocations(roles.locations.value); setDraftPrefText(roles.locations.text);
    const c = profile?.compensation ?? {}; const l = profile?.location ?? {};
    setDraftSalary(salaryDraft(c, profileCountry(profile), profileCurrency(profile))); setDraftSalaryChanged(false);
    // Flexibility and onsite-availability are now one field — merge them so
    // anything already saved under the old, separate field isn't hidden.
    setDraftLocFlex([c.location_flexibility, l.onsite_availability].filter(Boolean).join(" · "));
    setDraftTimezone(l.timezone || localTimeZone()); setDraftVisaStatus(l.visa_status ?? ""); setDraftCountry(l.country ?? "");
    setDraftWorkCountries(savedWorkCountries(profile as Profile | null));
    setDraftWorkLanguages(prefillLanguages(profile as Profile | null, cv?.languages ?? []));
    setDraftWorkCountriesChanged(false); setDraftWorkLanguagesChanged(false);
    setDraftCountryText(""); setDraftLanguageText("");
    startEdit("preferences");
  }
  function startExperience() {
    setDraftExperience((cv?.experience ?? []).map(e => ({ ...e, highlights: [...e.highlights] })));
    startEdit("experience");
  }
  function startSkills() {
    setDraftSkills((cv?.skills ?? []).map(s => ({ category: s.category, items: [...s.items] })));
    startEdit("skills");
  }
  function startEducation() {
    setDraftEducation((cv?.education ?? []).map(e => ({ ...e })));
    setDraftCertifications((cv?.certifications ?? []).map(x => ({ ...x })));
    startEdit("education");
  }
  function startProjects() {
    setDraftProjects((cv?.projects ?? []).map(x => ({ ...x, highlights: [...x.highlights] })));
    startEdit("projects");
  }

  // ── renders ────────────────────────────────────────────────────────────────

  const checklist = React.useMemo(
    () => buildChecklist(profile ?? {}, cv ?? {}, user?.resumeKey ?? null),
    [profile, cv, user?.resumeKey],
  );
  const completedCount = checklist.filter(i => i.done).length;
  const completionPct = Math.round((completedCount / checklist.length) * 100);

  // The visa statuses of the country the user lives in come first.
  const homeCode = profileCountry({ location: { country: draftCountry } });
  const visaOptions = React.useCallback(() => visaList(homeCode), [homeCode]);

  if (loading) return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-6 px-4 pb-20 pt-8 sm:px-6 sm:pt-10">
      <div className="space-y-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="flex gap-5 border-b border-border/70 pb-3.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-4 w-16" />
        ))}
      </div>
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="surface space-y-5 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-8 w-16 rounded-lg" />
          </div>
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
            {Array.from({ length: 4 }).map((_, j) => (
              <div key={j} className="space-y-2">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-4/5" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
  if (pageError) return (
    <div className="mx-auto max-w-3xl px-4 pt-8 sm:px-6 sm:pt-10">
      <div role="alert" className="notice-error">{pageError}</div>
    </div>
  );

  const p = profile ?? {};
  const c = cv ?? {};
  const isEditing = (s: SectionKey) => editing[s] ?? false;
  const isSaving = (s: SectionKey) => saving[s] ?? false;
  const sectionError = (s: SectionKey) => errors[s] ?? null;
  // Only this section shows it, and the first country read builds the place tables.
  const savedSalary = activeSection === "section-preferences" ? salaryText(p.compensation, profileCountry(p)) : "";
  // While editing, the countries follow the country and visa status as typed.
  const workSources = workCountrySources(activeSection !== "section-preferences" ? null : (isEditing("preferences")
    ? { ...p, location: { ...p.location, country: draftCountry, visa_status: draftVisaStatus } }
    : p) as Profile);

  // The dropdowns' lists: places and schools in the user's country come first, and so do its permits.
  const home = (isEditing("preferences") ? draftCountry : p.location?.country) || p.candidate?.location;
  const near = (list: string): OptionSource => ({ list, near: home });

  // What a scan still waits for: as typed while editing, as saved otherwise.
  const rolesMissing = isEditing("preferences") ? draftTitles.length === 0 : !hasRoleIndicator(p.matching);
  const placesMissing = isEditing("preferences") ? draftPrefLocations.length === 0 && !draftRemoteOk : !hasLocationIndicator(p.matching);

  const remoteOption = (on: boolean) => cn(
    "flex min-h-10 flex-1 items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 ease-out active:scale-[0.97]",
    on ? "border-primary bg-primary/5 text-foreground" : "border-input text-muted-foreground hover:bg-accent/60 hover:text-foreground",
  );
  const remoteMark = (on: boolean) => (
    <span aria-hidden="true" className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-150", on ? "border-primary" : "border-input")}>
      <span className={cn("h-2 w-2 rounded-full bg-primary transition-transform duration-150 ease-out", on ? "scale-100" : "scale-0")} />
    </span>
  );

  return (
    <div ref={pageRef} className="mx-auto max-w-3xl space-y-6 px-4 pb-20 pt-8 sm:px-6 sm:pt-10">
      <div className="enter">
        <Link
          href="/"
          className="-ml-2.5 inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem] font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-foreground/[0.06] hover:text-foreground active:scale-[0.97]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to your pipeline
        </Link>
        <h1 className="h-page mt-3">Your profile</h1>
        <p className="mt-1.5 text-[0.9375rem] text-muted-foreground">
          {user?.name ? `Hi ${user.name.split(" ")[0]} — keep this current so we can match and score roles for you.` : "Keep this current so we can match and score roles for you."}
        </p>
      </div>

      {/* ── Profile completeness: a thin bar and what is still missing, each a way to its tab ── */}
      {completionPct < 100 && (
        <div className="enter space-y-3" style={step(1)}>
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-medium">Profile completeness</p>
            <p className="num text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{completedCount}/{checklist.length}</span> · {completionPct}%
            </p>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Profile completeness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={completionPct}
          >
            <div
              className="h-full origin-left rounded-full bg-primary transition-transform duration-700 ease-out"
              style={{ transform: `scaleX(${completionPct / 100})` }}
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {checklist.filter(i => !i.done).map(i => (
              <button key={i.label} type="button" onClick={() => setActiveSection(i.id)}
                className="chip gap-2 transition-[background-color,transform] duration-150 ease-out hover:bg-accent active:scale-[0.97]">
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-muted-foreground" />
                {i.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Quick section nav ── */}
      <ProfileNav tabs={SECTION_NAV} active={activeSection} onSelect={setActiveSection} />

      {/* ── Basics: account, personal info, then résumé ── */}
      {activeSection === "section-basics" && (
        <div className="space-y-6">
          <Section id="section-account" title="Personal info"
            editing={isEditing("account") || isEditing("personal")} saving={isSaving("account") || isSaving("personal")} error={sectionError("account") || sectionError("personal")}
            onEdit={() => { startAccount(); startPersonal(); }}
            onSave={() => { save("account", { name: draftFullName }, true); save("personal", { profile: { candidate: { ...(p.candidate ?? {}), full_name: draftFullName, phone: draftPhone, location: draftLocation, linkedin: draftLinkedin, portfolio_url: draftPortfolio, email: draftContactEmail } } }); }}
            onCancel={() => { cancelEdit("account"); cancelEdit("personal"); }}>
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                {user?.image
                  ? <img src={user.image} alt={user.name ? `${user.name}'s avatar` : "Profile avatar"} className="h-12 w-12 shrink-0 rounded-full" />
                  : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted"><UserIcon className="h-5 w-5 text-muted-foreground" /></span>}
                <dl className="min-w-0 flex-1">
                  <Field label="Email" value={user?.email ?? "—"} editing={false} onChange={() => { }} />
                </dl>
              </div>

              <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
                <Field label="Full name" value={isEditing("personal") ? draftFullName : (p.candidate?.full_name ?? "")} editing={isEditing("personal")} onChange={setDraftFullName} placeholder="Your full name" />
                <Field label="Phone" value={isEditing("personal") ? draftPhone : (p.candidate?.phone ?? "")} editing={isEditing("personal")} onChange={setDraftPhone} placeholder="Phone, with country code" type="tel" />
                <Field label="Location" value={isEditing("personal") ? draftLocation : (p.candidate?.location ?? "")} editing={isEditing("personal")} onChange={setDraftLocation} placeholder="City, country" options={{ source: near("homes") }} />
                <Field label="LinkedIn" value={isEditing("personal") ? draftLinkedin : (p.candidate?.linkedin ?? "")} editing={isEditing("personal")} onChange={setDraftLinkedin} placeholder="https://linkedin.com/in/..." type="url" />
                <Field label="Website, portfolio or GitHub" value={isEditing("personal") ? draftPortfolio : (p.candidate?.portfolio_url ?? "")} editing={isEditing("personal")} onChange={setDraftPortfolio} placeholder="https://..." type="url" />
                {/* Distinct from the read-only account email above: this is the
                    address pulled off the résumé and printed on generated CVs
                    (src/lib/candidate-loader.ts). */}
                <Field label="Contact email (on your CV)" value={isEditing("personal") ? draftContactEmail : (p.candidate?.email ?? "")} editing={isEditing("personal")} onChange={setDraftContactEmail} placeholder="jane@example.com" type="email" />
              </div>
            </div>
          </Section>

          <ResumeSection
            resumeKey={user?.resumeKey ?? null} resumeUpdatedAt={user?.resumeUpdatedAt ?? null}
            onUploaded={(key, updatedAt) => setUser(u => u ? { ...u, resumeKey: key || null, resumeUpdatedAt: updatedAt || null } : u)}
            hasDetails={hasDetails(profile, cv)}
            onExtracted={(newProfile, newCv, mode) => {
              setProfile(newProfile); setCv(newCv);
              // An open form still holds the details from before: saving it would put them back.
              if (mode === "replace") setEditing({});
            }}
          />
        </div>
      )}

      {/* ── Career Profile ── */}
      {activeSection === "section-career" && (
        <Section id="section-career" title="Career profile"
          editing={isEditing("career")} saving={isSaving("career")} error={sectionError("career")}
          onEdit={startCareer}
          onSave={() => save("career", {
            profile: {
              narrative: { ...(p.narrative ?? {}), headline: draftHeadline, exit_story: draftExitStory },
            },
            // Same text as the profile's "Professional summary" — kept in sync
            // with cv.summary so it also satisfies the CV-readiness check.
            cv: { summary: draftExitStory },
          })}
          onCancel={() => cancelEdit("career")}>
          <div className="space-y-5">
            <Field label="Headline" value={isEditing("career") ? draftHeadline : (p.narrative?.headline ?? "")} editing={isEditing("career")} onChange={setDraftHeadline} placeholder="e.g. Senior Software Engineer · AI/ML" options={{ source: LIST.titles }} />
            <Field label="Professional summary" value={isEditing("career") ? draftExitStory : (p.narrative?.exit_story ?? "")} editing={isEditing("career")} onChange={setDraftExitStory} placeholder="Your background, motivations, and what you're looking for…" multiline />
          </div>
        </Section>
      )}

      {/* ── Job preferences ── */}
      {activeSection === "section-preferences" && (
        <>
        <div className="enter" style={step(1)}>
          <AlertsSwitch
            enabled={user?.alertsEnabled ?? true}
            saving={isSaving("alerts")}
            onChange={(next) => save("alerts", { alertsEnabled: next })}
          />
        </div>
        <Section id="section-preferences" title="Job preferences" long
          description="What we search for, and what we check each job against. Saving removes scanned jobs that no longer fit."
          editing={isEditing("preferences")} saving={isSaving("preferences")} error={sectionError("preferences")}
          onEdit={startPreferences}
          onSave={() => {
            const saved = preferencesSave(p, {
              roles: {
                titles: withTyped(draftTitles, draftTitleText),
                avoid: withTyped(draftAvoid, draftAvoidText),
                remoteOk: draftRemoteOk,
                locations: { value: draftPrefLocations, text: draftPrefText },
              },
              work: {
                salary: { value: draftSalary, changed: draftSalaryChanged },
                flexibility: draftLocFlex,
                timezone: draftTimezone, country: draftCountry, visaStatus: draftVisaStatus,
                countries: { value: draftWorkCountries, changed: draftWorkCountriesChanged, text: draftCountryText },
                languages: { value: draftWorkLanguages, changed: draftWorkLanguagesChanged, text: draftLanguageText },
              },
            });
            if (!saved.ok) { refuse("preferences", saved); return; }
            void save("preferences", { profile: saved.profile });
          }}
          onCancel={() => cancelEdit("preferences")}>
          <div className="space-y-6">
            {(rolesMissing || placesMissing) && !isEditing("preferences") && (
              <div className="notice-warn flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-ctp-yellow" />
                <span>Scans are blocked until you&apos;ve added at least one job title and one location — or allowed remote roles.</span>
              </div>
            )}

            {/* ── Roles ── */}
            <Group title="Roles" missing={rolesMissing}>
              <ChipsField label="Job titles you want" values={isEditing("preferences") ? draftTitles : (p.matching?.include_titles ?? [])} editing={isEditing("preferences")} onChange={setDraftTitles} placeholder="Search job titles…" source={LIST.titles} hint={TITLES_HINT} typed={{ text: draftTitleText, onText: setDraftTitleText }} />
              <ChipsField label="Avoid these roles" values={isEditing("preferences") ? draftAvoid : openRolesAndPlaces(p.matching).avoid} editing={isEditing("preferences")} onChange={setDraftAvoid} placeholder="e.g. senior, staff, sales, recruiter…" source={LIST.avoid} typed={{ text: draftAvoidText, onText: setDraftAvoidText }} />
              {!isEditing("preferences") && (p.matching?.include_titles?.length ?? 0) > 0 && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Both lists are inferred from your résumé — edit them to add anything we missed.
                </p>
              )}
            </Group>

            {/* ── Location ── */}
            <div className="border-t border-border/70 pt-6">
              <Group title="Location" missing={placesMissing}>
                <ChipsField label="Preferred locations" values={isEditing("preferences") ? draftPrefLocations : (p.matching?.preferred_locations ?? [])} editing={isEditing("preferences")} onChange={setDraftPrefLocations} placeholder="Search cities, regions and countries…" source={near("places")} hint={LOCATIONS_HINT} typed={{ text: draftPrefText, onText: v => { setDraftPrefText(v); editedBox("locations"); }, check: placeError, problem: problem?.box === "locations" ? problem.error : null }} />

                {/* Remote: one of two choices while editing, a plain value otherwise */}
                <div className="space-y-2">
                  <span className="label block">Remote work</span>
                  {isEditing("preferences") ? (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        aria-pressed={draftRemoteOk}
                        onClick={() => setDraftRemoteOk(true)}
                        className={remoteOption(draftRemoteOk)}
                      >
                        {remoteMark(draftRemoteOk)}
                        Yes — include remote roles
                      </button>
                      <button
                        type="button"
                        aria-pressed={!draftRemoteOk}
                        onClick={() => setDraftRemoteOk(false)}
                        className={remoteOption(!draftRemoteOk)}
                      >
                        {remoteMark(!draftRemoteOk)}
                        No — only my locations
                      </button>
                    </div>
                  ) : (
                    <p className="text-sm leading-6">
                      {(p.matching?.remote_ok ?? true) ? "Remote OK" : "Locations only"}
                    </p>
                  )}
                </div>
                <Field label="Anything else about location" helpText={isEditing("preferences") ? "(optional — used to score a job, never to hide one)" : undefined} value={isEditing("preferences") ? draftLocFlex : ([p.compensation?.location_flexibility, p.location?.onsite_availability].filter(Boolean).join(" · "))} editing={isEditing("preferences")} onChange={setDraftLocFlex} placeholder="Remote-first, open to hybrid; can travel occasionally if needed" />
              </Group>
            </div>

            {/* ── Right to work and languages: the countries follow the two boxes above them ── */}
            <div className="border-t border-border/70 pt-6">
              <Group title="Right to work and languages">
                <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
                  <Field label="Country you live in" value={isEditing("preferences") ? draftCountry : (p.location?.country ?? "")} editing={isEditing("preferences")} onChange={setDraftCountry} placeholder="e.g. Canada" options={{ source: countryList, browse: true, only: "No country matches" }} />
                  <Field label="Visa status" value={isEditing("preferences") ? draftVisaStatus : (p.location?.visa_status ?? "")} editing={isEditing("preferences")} onChange={setDraftVisaStatus} placeholder="Your citizenship or work permit, e.g. Canadian citizen" options={{ source: visaOptions, browse: true }} />
                </div>
                <WorkCountriesField value={isEditing("preferences") ? draftWorkCountries : savedWorkCountries(p as Profile)} sources={workSources} editing={isEditing("preferences")} onChange={v => { setDraftWorkCountries(v); setDraftWorkCountriesChanged(true); }} text={draftCountryText} onText={v => { setDraftCountryText(v); editedBox("countries"); }} problem={problem} />
                <WorkLanguagesField value={isEditing("preferences") ? draftWorkLanguages : prefillLanguages(p as Profile, c.languages ?? [])} editing={isEditing("preferences")} onChange={v => { setDraftWorkLanguages(v); setDraftWorkLanguagesChanged(true); }} text={draftLanguageText} onText={v => { setDraftLanguageText(v); editedBox("languages"); }} problem={problem} />
              </Group>
            </div>

            {/* ── Pay and time zone ── */}
            <div className="border-t border-border/70 pt-6">
              <Group title="Pay and time zone">
                <div className={cn("grid grid-cols-1 gap-x-6 gap-y-5", !isEditing("preferences") && "sm:grid-cols-2")}>
                  {isEditing("preferences")
                    ? <SalaryFields draft={draftSalary} onChange={v => { setDraftSalary(v); setDraftSalaryChanged(true); editedBox("from", "to", "currency"); }} currencyHint={profileCurrency(p)} inputClassName={inputCls} problem={problem} />
                    : <Field label="Target salary" value={savedSalary || (p.compensation?.target_range ?? "")} editing={false} onChange={() => {}} />}
                  <Field label="Time zone" value={isEditing("preferences") ? draftTimezone : (p.location?.timezone ?? "")} editing={isEditing("preferences")} onChange={setDraftTimezone} placeholder={localTimeZone()} options={{ source: near("zones"), browse: true, only: "No time zone matches" }} />
                </div>
              </Group>
            </div>
          </div>
        </Section>
        </>
      )}

      {/* ── CV: Experience ── */}
      {activeSection === "section-experience" && (
        <Section id="section-experience" title="Work experience"
          editing={isEditing("experience")} saving={isSaving("experience")} error={sectionError("experience")}
          onEdit={startExperience}
          onSave={() => save("experience", { cv: { experience: draftExperience.map(({ typed, ...x }) => ({ ...x, highlights: withTyped(x.highlights, typed) })) } })}
          onCancel={() => cancelEdit("experience")}>
          <div className="space-y-5">
            <Entries>
              {(isEditing("experience") ? draftExperience : ((c.experience ?? []) as Array<Editing<Experience>>)).map((exp, i) => (
                <EntryCard key={i} editing={isEditing("experience")} onRemove={() => setDraftExperience(d => d.filter((_, j) => j !== i))}>
                  {isEditing("experience") ? (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Combobox value={exp.company} onChange={v => setDraftExperience(d => d.map((x, j) => j === i ? { ...x, company: v } : x))} source={LIST.companies} placeholder="Company" aria-label="Company" className={inputCls} />
                        <Combobox value={exp.role} onChange={v => setDraftExperience(d => d.map((x, j) => j === i ? { ...x, role: v } : x))} source={LIST.titles} placeholder="Role / Title" aria-label="Role / Title" className={inputCls} />
                        <Combobox value={exp.location} onChange={v => setDraftExperience(d => d.map((x, j) => j === i ? { ...x, location: v } : x))} source={near("workplaces")} placeholder="Location" aria-label="Location" className={inputCls} />
                        <input value={exp.period} onChange={e => setDraftExperience(d => d.map((x, j) => j === i ? { ...x, period: e.target.value } : x))} placeholder="Period (e.g. Jan 2022 – Present)" aria-label="Period" className={inputCls} />
                      </div>
                      <ChipsField label="Highlights" values={exp.highlights} editing onChange={v => setDraftExperience(d => d.map((x, j) => j === i ? { ...x, highlights: v } : x))} placeholder="Add a bullet point…" typed={{ text: exp.typed ?? "", onText: typed => setDraftExperience(d => d.map((x, j) => j === i ? { ...x, typed } : x)) }} />
                    </div>
                  ) : (
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                        <p className={entryTitle}>{exp.company}</p>
                        <p className="text-xs tabular-nums text-muted-foreground">{exp.period}</p>
                      </div>
                      <p className={cn(entryMeta, "mt-0.5")}>{exp.role}{exp.location ? ` · ${exp.location}` : ""}</p>
                      {exp.highlights.length > 0 && (
                        <ul className={entryBullets}>
                          {exp.highlights.map((h, hi) => <li key={hi}>{h}</li>)}
                        </ul>
                      )}
                    </div>
                  )}
                </EntryCard>
              ))}
            </Entries>
            {isEditing("experience") && <AddButton onClick={() => setDraftExperience(d => [...d, { company: "", role: "", location: "", period: "", highlights: [] }])} label="Add experience" />}
            {!isEditing("experience") && (c.experience ?? []).length === 0 && <p className="text-sm text-muted-foreground">No experience added yet.</p>}
          </div>
        </Section>
      )}

      {/* ── CV: Skills ── */}
      {activeSection === "section-skills" && (
        <Section id="section-skills" title="Skills"
          editing={isEditing("skills")} saving={isSaving("skills")} error={sectionError("skills")}
          onEdit={startSkills}
          onSave={() => save("skills", { cv: { skills: draftSkills.map(({ typed, ...x }) => ({ ...x, items: withTyped(x.items, typed) })) } })}
          onCancel={() => cancelEdit("skills")}>
          <div className="space-y-5">
            <Entries plain={!isEditing("skills")}>
              {(isEditing("skills") ? draftSkills : ((c.skills ?? []) as Array<Editing<SkillGroup>>)).map((sg, i) => (
                <EntryCard key={i} editing={isEditing("skills")} onRemove={() => setDraftSkills(d => d.filter((_, j) => j !== i))}>
                  {isEditing("skills") ? (
                    <div className="space-y-4">
                      <Combobox value={sg.category} onChange={v => setDraftSkills(d => d.map((x, j) => j === i ? { ...x, category: v } : x))} source={LIST.skillGroups} browse placeholder="Category (e.g. Languages, Frameworks)" aria-label="Category" className={inputCls} />
                      <ChipsField label="Items" values={sg.items} editing onChange={v => setDraftSkills(d => d.map((x, j) => j === i ? { ...x, items: v } : x))} placeholder="Search skills…" source={skillsFor(sg)} typed={{ text: sg.typed ?? "", onText: typed => setDraftSkills(d => d.map((x, j) => j === i ? { ...x, typed } : x)) }} />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="label">{sg.category}</p>
                      <ul className="flex flex-wrap gap-1.5">
                        {sg.items.map((item, ii) => <li key={ii} className="chip">{item}</li>)}
                      </ul>
                    </div>
                  )}
                </EntryCard>
              ))}
            </Entries>
            {isEditing("skills") && <AddButton onClick={() => setDraftSkills(d => [...d, { category: "", items: [] }])} label="Add skill group" />}
            {!isEditing("skills") && (c.skills ?? []).length === 0 && <p className="text-sm text-muted-foreground">No skills added yet.</p>}
          </div>
        </Section>
      )}

      {/* ── CV: Education & certifications ── */}
      {activeSection === "section-education" && (
        <Section id="section-education" title="Education & certifications"
          editing={isEditing("education")} saving={isSaving("education")} error={sectionError("education")}
          onEdit={startEducation}
          onSave={() => save("education", { cv: { education: draftEducation, certifications: draftCertifications } })}
          onCancel={() => cancelEdit("education")}>
          <div className="space-y-6">
            <Group title="Education">
              <Entries>
                {(isEditing("education") ? draftEducation : (c.education ?? [])).map((ed, i) => (
                  <EntryCard key={i} editing={isEditing("education")} onRemove={() => setDraftEducation(d => d.filter((_, j) => j !== i))}>
                    {isEditing("education") ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Combobox value={ed.institution} onChange={v => setDraftEducation(d => d.map((x, j) => j === i ? { ...x, institution: v } : x))} source={near("schools")} placeholder="Institution" aria-label="Institution" className={inputCls} />
                          <Combobox value={ed.degree} onChange={v => setDraftEducation(d => d.map((x, j) => j === i ? { ...x, degree: v } : x))} source={LIST.degrees} browse placeholder="Degree" aria-label="Degree" className={inputCls} />
                          <Combobox value={ed.field} onChange={v => setDraftEducation(d => d.map((x, j) => j === i ? { ...x, field: v } : x))} source={LIST.fields} placeholder="Field of study" aria-label="Field of study" className={inputCls} />
                          <input value={ed.period} onChange={e => setDraftEducation(d => d.map((x, j) => j === i ? { ...x, period: e.target.value } : x))} placeholder="Period (e.g. 2018 – 2022)" aria-label="Period" className={inputCls} />
                        </div>
                        <textarea value={ed.details} onChange={e => setDraftEducation(d => d.map((x, j) => j === i ? { ...x, details: e.target.value } : x))} placeholder="Details (GPA, honours, coursework…)" aria-label="Details" rows={2} className={areaCls} />
                      </div>
                    ) : (
                      <div>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                          <p className={entryTitle}>{ed.institution}</p>
                          <p className="text-xs tabular-nums text-muted-foreground">{ed.period}</p>
                        </div>
                        <p className={cn(entryMeta, "mt-0.5")}>{[ed.degree, ed.field].filter(Boolean).join(", ")}</p>
                        {ed.details ? <p className={cn(entryMeta, "mt-1.5 leading-relaxed")}>{ed.details}</p> : null}
                      </div>
                    )}
                  </EntryCard>
                ))}
              </Entries>
              {isEditing("education") && <AddButton onClick={() => setDraftEducation(d => [...d, { institution: "", degree: "", field: "", period: "", details: "" }])} label="Add education" />}
              {!isEditing("education") && (c.education ?? []).length === 0 && <p className="text-sm text-muted-foreground">No education added yet.</p>}
            </Group>

            <div className="border-t border-border/70 pt-6">
              <Group title="Certifications">
                <Entries>
                  {(isEditing("education") ? draftCertifications : (c.certifications ?? [])).map((ct, i) => (
                    <EntryCard key={i} editing={isEditing("education")} onRemove={() => setDraftCertifications(d => d.filter((_, j) => j !== i))}>
                      {isEditing("education") ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <Combobox value={ct.name} onChange={v => setDraftCertifications(d => d.map((x, j) => j === i ? { ...x, name: v } : x))} source={LIST.certificates} onPick={o => { if (o.detail) setDraftCertifications(d => d.map((x, j) => j === i ? { ...x, issuer: o.detail ?? "" } : x)); }} placeholder="Name" aria-label="Name" className={inputCls} />
                          <Combobox value={ct.issuer} onChange={v => setDraftCertifications(d => d.map((x, j) => j === i ? { ...x, issuer: v } : x))} source={LIST.issuers} browse placeholder="Issuer" aria-label="Issuer" className={inputCls} />
                          <Combobox value={ct.year} onChange={v => setDraftCertifications(d => d.map((x, j) => j === i ? { ...x, year: v } : x))} source={yearList} browse placeholder="Year" aria-label="Year" className={inputCls} />
                        </div>
                      ) : (
                        <p className="text-sm">
                          <span className="font-semibold">{ct.name}</span>
                          <span className="text-muted-foreground">{[ct.issuer, ct.year].filter(Boolean).map(v => ` · ${v}`).join("")}</span>
                        </p>
                      )}
                    </EntryCard>
                  ))}
                </Entries>
                {isEditing("education") && <AddButton onClick={() => setDraftCertifications(d => [...d, { name: "", issuer: "", year: "" }])} label="Add certification" />}
                {!isEditing("education") && (c.certifications ?? []).length === 0 && <p className="text-sm text-muted-foreground">No certifications added yet.</p>}
              </Group>
            </div>
          </div>
        </Section>
      )}

      {/* ── CV: Projects ── */}
      {activeSection === "section-projects" && (
        <Section id="section-projects" title="Projects"
          editing={isEditing("projects")} saving={isSaving("projects")} error={sectionError("projects")}
          onEdit={startProjects}
          onSave={() => save("projects", { cv: { projects: draftProjects.map(({ typed, ...x }) => ({ ...x, highlights: withTyped(x.highlights, typed) })) } })}
          onCancel={() => cancelEdit("projects")}>
          <div className="space-y-5">
            <Entries>
              {(isEditing("projects") ? draftProjects : ((c.projects ?? []) as Array<Editing<Project>>)).map((pr, i) => (
                <EntryCard key={i} editing={isEditing("projects")} onRemove={() => setDraftProjects(d => d.filter((_, j) => j !== i))}>
                  {isEditing("projects") ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <input value={pr.name} onChange={e => setDraftProjects(d => d.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} placeholder="Project name" aria-label="Project name" className={inputCls} />
                        <input value={pr.url} onChange={e => setDraftProjects(d => d.map((x, j) => j === i ? { ...x, url: e.target.value } : x))} placeholder="URL (optional)" aria-label="URL (optional)" type="url" className={inputCls} />
                      </div>
                      <textarea value={pr.description} onChange={e => setDraftProjects(d => d.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} placeholder="Short description" aria-label="Short description" rows={2} className={areaCls} />
                      <ChipsField label="Highlights" values={pr.highlights} editing onChange={v => setDraftProjects(d => d.map((x, j) => j === i ? { ...x, highlights: v } : x))} placeholder="Add a bullet point…" typed={{ text: pr.typed ?? "", onText: typed => setDraftProjects(d => d.map((x, j) => j === i ? { ...x, typed } : x)) }} />
                    </div>
                  ) : (
                    <div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                        <p className={entryTitle}>{pr.name}</p>
                        {pr.url ? <a href={pr.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Link <ExternalLink className="h-3 w-3" /></a> : null}
                      </div>
                      {pr.description ? <p className={cn(entryMeta, "mt-0.5 leading-relaxed")}>{pr.description}</p> : null}
                      {pr.highlights.length > 0 && (
                        <ul className={entryBullets}>
                          {pr.highlights.map((h, hi) => <li key={hi}>{h}</li>)}
                        </ul>
                      )}
                    </div>
                  )}
                </EntryCard>
              ))}
            </Entries>
            {isEditing("projects") && <AddButton onClick={() => setDraftProjects(d => [...d, { name: "", description: "", url: "", highlights: [] }])} label="Add project" />}
            {!isEditing("projects") && (c.projects ?? []).length === 0 && <p className="text-sm text-muted-foreground">No projects added yet.</p>}
          </div>
        </Section>
      )}

      {activeSection === "section-data" && (
        <div className="enter" style={step(1)}>
          <YourData />
        </div>
      )}
    </div>
  );
}
