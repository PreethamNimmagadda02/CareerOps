/**
 * Word lists for the tailored-résumé truth rules (`src/lib/tailor.ts`).
 *
 * Pure data: client components import this module through `tailor.ts`.
 */

/** Tool and language names that count as a skill claim even in lower case. Words that are
 *  also ordinary English ("go", "rust", "swift", "spring", "express", "react", "rails", "chef",
 *  "puppet", "salt", "spark", "excel", "helm", "bootstrap", "r", "c") are deliberately absent:
 *  most are in AMBIGUOUS_SKILLS, which counts them only when capitalised. */
export const KNOWN_SKILLS: ReadonlySet<string> = new Set([
  "python",
  "java",
  "javascript",
  "typescript",
  "kotlin",
  "scala",
  "golang",
  "ruby",
  "php",
  "perl",
  "haskell",
  "elixir",
  "erlang",
  "clojure",
  "c++",
  "c#",
  "f#",
  "objective-c",
  "matlab",
  "fortran",
  "cobol",
  "solidity",
  "lua",
  "dart",
  "sql",
  "nosql",
  "graphql",
  "html",
  "css",
  "sass",
  "bash",
  "powershell",
  "django",
  "flask",
  "fastapi",
  "node.js",
  "nodejs",
  "next.js",
  "nextjs",
  "vue",
  "vue.js",
  "angular",
  "svelte",
  "jquery",
  "redux",
  "webpack",
  "vite",
  "tailwind",
  "laravel",
  "symfony",
  ".net",
  "asp.net",
  "pytorch",
  "tensorflow",
  "keras",
  "scikit-learn",
  "sklearn",
  "pandas",
  "numpy",
  "pyspark",
  "hadoop",
  "airflow",
  "dbt",
  "langchain",
  "kafka",
  "rabbitmq",
  "celery",
  "redis",
  "postgres",
  "postgresql",
  "mysql",
  "sqlite",
  "mongodb",
  "dynamodb",
  "cassandra",
  "elasticsearch",
  "snowflake",
  "bigquery",
  "redshift",
  "databricks",
  "kubernetes",
  "k8s",
  "docker",
  "terraform",
  "ansible",
  "jenkins",
  "circleci",
  "gitlab",
  "github",
  "bitbucket",
  "aws",
  "gcp",
  "azure",
  "cloudformation",
  "pulumi",
  "istio",
  "prometheus",
  "grafana",
  "datadog",
  "splunk",
  "kibana",
  "nginx",
  "linux",
  "git",
  "jira",
  "figma",
  "tableau",
  "looker",
  "powerbi",
  "salesforce",
  "hubspot",
  "openai",
  "llm",
  "llms",
]);

/** Generic business and engineering words that never count as a claim. */
export const COMMON_TERMS: ReadonlySet<string> = new Set([
  "api",
  "apis",
  "ui",
  "ux",
  "mvp",
  "mvps",
  "kpi",
  "kpis",
  "okr",
  "okrs",
  "roi",
  "sla",
  "slas",
  "qa",
  "b2b",
  "b2c",
  "saas",
  "ceo",
  "cto",
  "cfo",
  "coo",
  "vp",
  "pm",
  "pr",
  "prs",
  "hr",
  "it",
  "r&d",
  "faq",
  "url",
  "urls",
  "id",
  "ids",
]);

/** Skill names that are also ordinary English words. Capitalised ("Go", "React"), in any position,
 *  they claim the skill, and count as in the CV only where the CV has the same capitalised
 *  spelling as a whole word: "go-to-market" or "react to" don't back "Go" or "React". In lower
 *  case they are just words. The single letters "r" and "c" are left out: a capital single
 *  letter is usually an initial or a grade ("Series C", "Plan B"). Words in KNOWN_SKILLS (such
 *  as "ruby" and "dart") are left out too: those count in any case. "next" is left out because
 *  "Next-gen" and "Next" open ordinary sentences; "Next.js" is its own token. */
export const AMBIGUOUS_SKILLS: ReadonlySet<string> = new Set(
  (
    "go rust swift spring express react rails chef puppet salt spark excel helm bootstrap " +
    "elm julia flutter ember hive"
  ).split(" "),
);

/** Résumé action verbs, lower case, in base and irregular past forms. A highlight may start a
 *  sentence with one of these, with its -s, -es or -ing form ("Leads", "Pushes", "Managing",
 *  "Running"), or with any word ending in "ed", without it counting as a name. Regular past
 *  forms ("Migrated") are covered by the "ed" rule. Never add a tool name here. */
export const RESUME_VERBS: ReadonlySet<string> = new Set(
  // Irregular past forms, with their base forms.
  (
    "lead led build built run ran make made grow grew drive drove write wrote win won cut set " +
    "take took sell sold teach taught hold held keep kept find found bring brought oversee " +
    "oversaw undertake undertook rebuild rebuilt rewrite rewrote begin began become became " +
    "spin spun stand stood speed sped give gave meet met send sent spend spent choose chose " +
    "draw drew beat hit put uphold upheld overcome overcame forecast " +
    "paid laid split shut spoke broke saw dealt sought learnt struck fed got knew left let " +
    "lost read rose stuck threw told thought understood overtook outgrew underwent withstood " +
    "rethought redid remade bought caught fought spread " +
    // Base forms of regular verbs.
    "accelerate achieve advise align analyse analyze architect assess audit automate boost " +
    "chair coach collaborate consolidate contribute convert coordinate create debug define " +
    "deliver deploy design develop document earn enable establish evaluate expand facilitate " +
    "guide handle head help hire identify implement improve increase influence initiate " +
    "integrate introduce investigate launch lower maintain manage mentor migrate model " +
    "modernise modernize monitor negotiate operate optimise optimize organise organize own " +
    "partner pilot plan prioritise prioritize produce prototype provide publish raise recruit " +
    "redesign reduce refactor remove replace research resolve review rework save scale secure " +
    "serve ship shorten simplify solve spearhead standardise standardize start steer " +
    "streamline support test train transform triage tune unify upgrade validate " +
    "use work champion onboard present push " +
    "leverage utilize utilise ensure conduct perform execute report foster enhance " +
    "troubleshoot act interview supervise track translate advocate participate administer " +
    "configure iterate diagnose scope estimate budget instrument benchmark deprecate " +
    "decommission centralize centralise revamp overhaul pioneer cultivate extend empower " +
    "educate pitch close " +
    // Hyphenated forms, which would otherwise be split at the hyphen.
    "co-founded co-led co-built co-wrote co-authored co-created co-designed " +
    "co-hosted co-managed co-organised co-organized co-ran co-taught"
  ).split(" "),
);

/** Ordinary words that open a sentence, lower case. A highlight may start a sentence with one
 *  ("This", "Across", "With") without it counting as a name. Number words are left out: they
 *  stay with the number check. */
export const FUNCTION_WORDS: ReadonlySet<string> = new Set(
  // Articles, demonstratives and possessives.
  (
    "a an the this these that those our my their its " +
    // Prepositions.
    "across with for over under from through during within by in on at to into onto via per " +
    "between among alongside after before since until without beyond around " +
    // Conjunctions and adverbs.
    "while when where also then together both all each every as and or but not now here there " +
    "again still once often always regularly independently successfully primarily " +
    // A few adjectives.
    "new key multiple several various major critical early end-to-end cross-functional " +
    // Other common openers ("Responsible for…", "Currently…").
    "responsible member part sole primary main core following including throughout " +
    "currently previously recently proactively consistently continuously personally jointly " +
    "single-handedly"
  ).split(" "),
);

/** First pieces of hyphenated words that may open a highlight, lower case: "Re-architected",
 *  "Hands-on", "Data-driven". A hyphenated opener is ordinary only when its first piece is one of
 *  these, an ordinary opening word, a résumé verb or a number word, and its later pieces are lower
 *  case; "Stripe-powered" is a name. Never add a tool or company name here. */
export const HYPHEN_PREFIXES: ReadonlySet<string> = new Set(
  (
    "re co pre post self multi cross non sub over under out up down end full half hands company " +
    "team org kick fast high low large small long short real near well best first top mid semi " +
    "anti inter intra de un next user customer client data cost time mission business open in " +
    "on off"
  ).split(" "),
);
