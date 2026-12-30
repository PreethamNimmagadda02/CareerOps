import { Wordmark } from "@/components/brand";
import {
  AI_PROVIDERS,
  BROWSER_STORAGE,
  CONTACT_PLACEHOLDER,
  COOKIES,
  DB_BACKUP_DAYS,
  HOSTING,
  LIST_SOURCES,
  LOG_RETENTION_DAYS,
  PRIVACY_CONTACT,
  PRIVACY_UPDATED,
} from "@/lib/privacy";
import { cn } from "@/lib/utils";
import { BRAND } from "../../../src/lib/brand";

export const metadata = { title: "Privacy" };

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

const defaultProvider = AI_PROVIDERS.find((p) => p.isDefault) ?? AI_PROVIDERS[0];
const otherProviders = AI_PROVIDERS.filter((p) => p !== defaultProvider)
  .map((p) => `${p.name} (${p.site})`)
  .join(" or ");

const DATA_LINK = "/profile#section-data";

/**
 * The privacy notice. Public (see `web/lib/public-paths.ts`), outside the signed-in shell,
 * and static: every fact comes from `web/lib/privacy.ts`.
 */
export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-dvh max-w-2xl space-y-10 px-5 pb-20 pt-6 sm:px-6">
      {/* Links between here and the app load the page in full, or Back would show the app as it was. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a
        href="/"
        className="inline-flex min-h-11 items-center rounded-lg transition-opacity duration-150 hover:opacity-80"
      >
        <Wordmark size="sm" />
      </a>

      <header className="enter space-y-3 pt-4">
        <h1 className="font-display text-4xl font-bold leading-[1.1] tracking-[-0.018em]">Privacy</h1>
        <p className="text-muted-foreground">
          {`How ${BRAND.name} handles your data. Updated ${PRIVACY_UPDATED}.`}
        </p>
      </header>

      <Section title="What we keep">
        <ul className={LIST}>
          <li>
            Your name, email address and picture from Google or GitHub, which you sign in with.
          </li>
          <li>
            The sign-in tokens Google or GitHub issue when you sign in. They are stored with your
            account and used only for signing in. They are deleted with your account and never
            included in your download.
          </li>
          <li>Your résumé file, and the profile and CV made from it, with your edits.</li>
          <li>
            The jobs we find for you or you add, with their scores, AI reports, your notes and
            status changes.
          </li>
          <li>Résumés tailored for a job, and their PDFs.</li>
          <li>A record of the runs you start, like finding and scoring jobs.</li>
        </ul>
      </Section>

      <Section title="Where it's kept">
        <p>{`On ${HOSTING.provider} in ${HOSTING.place}.`}</p>
      </Section>

      <Section title="Who else sees it">
        <ul className={LIST}>
          <li>
            <p>
              {`AI services. We use ${defaultProvider.name} (${defaultProvider.site}).`}
              {otherProviders && ` ${BRAND.name} can also be set to use ${otherProviders}.`} What we
              send:
            </p>
            <ul className={cn(LIST, "mt-2")}>
              <li>
                To fill in your profile: the text of your résumé, including your contact details.
              </li>
              <li>
                To score a job: your whole profile, your CV and the job&apos;s listing. Your profile
                holds your name, email address, phone number, location and links, your languages,
                salary expectations and job preferences, your visa status, and the countries where
                you can work.
              </li>
              <li>
                To tailor your résumé: your CV&apos;s summary, experience and skills, the job&apos;s
                listing, and the suggestions from its score report.
              </li>
            </ul>
          </li>
          <li>Google or GitHub, only to sign you in.</li>
          <li>
            Your profile picture is loaded from Google&apos;s or GitHub&apos;s servers, so your
            browser contacts them when it shows the picture.
          </li>
          <li>
            Nobody, for the lists that open as you type: places, job titles, skills, schools and
            companies come from lists inside {BRAND.name}, so what you type there stays with us.
          </li>
          <li>No ads, analytics or tracking.</li>
        </ul>
      </Section>

      <Section title="Cookies">
        <p>
          {BRAND.name} sets sign-in cookies, one for your time zone and one for your best score. On a
          secure connection the sign-in cookies&apos; names start with{" "}
          <code className={CODE}>__Secure-</code> or <code className={CODE}>__Host-</code>.
        </p>
        <NamedList items={COOKIES} />
        <p>Your browser also stores:</p>
        <NamedList items={BROWSER_STORAGE} />
      </Section>

      <Section title="How long we keep it">
        <ul className={LIST}>
          <li>
            Your data: until you delete your account, at the longest. A suggested job you never
            acted on is taken off your list after its listing closes.
          </li>
          <li>
            A résumé or tailored PDF you replace or remove: the old copy is kept until you delete
            your account.
          </li>
          <li>{`Server logs: ${days(LOG_RETENTION_DAYS)}.`}</li>
          <li>{`Database backups: ${days(DB_BACKUP_DAYS)}.`}</li>
        </ul>
        <p>Job listings are public and shared by everyone, so they stay when you leave.</p>
        <p>
          The AI services have their own rules for how long they keep what they get, which{" "}
          {BRAND.name} doesn&apos;t control.
        </p>
      </Section>

      <Section title="Download or delete your data">
        <ul className={LIST}>
          <li>
            Download:{" "}
            <a href={DATA_LINK} className={LINK}>
              Profile → Your data
            </a>{" "}
            → Download my data. You get one file with everything above, except sign-in tokens and
            the logs of your runs. Files like your résumé are listed by name; download them in{" "}
            {BRAND.name}.
          </li>
          <li>
            Delete:{" "}
            <a href={DATA_LINK} className={LINK}>
              Profile → Your data
            </a>{" "}
            → Delete my account. Everything above is deleted at once and you&apos;re signed out.{" "}
            {`Database backups clear within ${days(DB_BACKUP_DAYS)}.`}
          </li>
        </ul>
      </Section>

      <Section title="Where our lists come from">
        <p>
          The lists that open as you type are made from this public information, which we changed:
        </p>
        <ul className={LIST}>
          {LIST_SOURCES.map(({ name, url, what, licence }) => (
            <li key={name}>
              <a href={url} target="_blank" rel="noreferrer" className={LINK}>
                {name}
              </a>
              {`: ${what}. ${licence}.`}
            </li>
          ))}
        </ul>
        <p>
          This page includes information from the O*NET 31.1 Database by the U.S. Department of
          Labor, Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0
          license. O*NET® is a trademark of USDOL/ETA. {BRAND.name} has modified all or some of this
          information. USDOL/ETA has not approved, endorsed, or tested these modifications. This
          service uses the ESCO classification of the European Commission.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          {PRIVACY_CONTACT ? (
            <a href={contactHref(PRIVACY_CONTACT)} className={LINK}>
              {PRIVACY_CONTACT}
            </a>
          ) : (
            CONTACT_PLACEHOLDER
          )}
        </p>
      </Section>
    </main>
  );
}

const LIST = "list-disc space-y-2 pl-5 marker:text-muted-foreground";
const LINK = "font-medium text-primary underline-offset-4 hover:underline";
const CODE = "rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.8125rem]";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t border-border/70 pt-8 text-[0.9375rem] leading-relaxed">
      <h2 className="h-title">{title}</h2>
      {children}
    </section>
  );
}

function NamedList({ items }: { items: readonly { name: string; purpose: string }[] }) {
  return (
    <ul className={LIST}>
      {items.map(({ name, purpose }) => (
        <li key={name}>
          <code className={CODE}>{name}</code> — {purpose}
        </li>
      ))}
    </ul>
  );
}

/** An email address becomes a mailto link; anything else is used as the link itself. */
function contactHref(contact: string): string {
  return contact.includes("@") && !contact.includes("://") ? `mailto:${contact}` : contact;
}
