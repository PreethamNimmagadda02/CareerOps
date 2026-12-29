/**
 * What the dropdowns list first: the commonest skills, fields of study, certificates and employers,
 * under the names people use. The public lists beside this file (`*-data.json`) follow them, and
 * are far longer. One entry a line: the name, then other names it is found by.
 */
import { listed } from "../../../src/lib/common-skills";
import type { Option } from "./match";
import type { SkillGroupId } from "./skill-headings";

export { COMMON_SKILLS } from "../../../src/lib/common-skills";

/**
 * The skills each kind of group (`skill-headings.ts`) lists first. A row is a list of its own, and
 * a kind with several gives a share of each: names from `COMMON_SKILLS`, and with "@" every skill
 * of a kind, those of the public list after the common ones.
 */
export const SKILL_GROUPS: Readonly<Record<SkillGroupId, readonly string[]>> = {
  // Two lists of their own: `lists.ts` puts them in.
  spoken: [],
  certificates: [],
  languages: ["@Programming language; @Programming"],
  frameworks: ["@Framework or library; @Web development"],
  frontend: [
    "React; JavaScript; TypeScript; HTML; CSS; Next.js; Angular; Vue.js; Svelte; Redux; Tailwind CSS; Bootstrap; Sass; jQuery; Webpack; Vite; Nuxt; Remix; Astro; D3.js; Three.js; GraphQL; REST APIs; WebSockets; Accessibility; Figma; Jest; Cypress; Playwright; @Web development",
  ],
  backend: [
    "Node.js; Python; Java; Go; C#; PHP; Ruby; Express.js; NestJS; Django; Flask; FastAPI; Spring Boot; Spring Framework; Hibernate; .NET; ASP.NET Core; Ruby on Rails; Laravel; REST APIs; GraphQL; gRPC; Microservices; API Design; PostgreSQL; MySQL; MongoDB; Redis; Apache Kafka; Docker; Prisma; WebSockets; Serverless; Rust; Kotlin; Scala; Elixir; @Framework or library",
  ],
  web: [
    "React; JavaScript; TypeScript; HTML; CSS; Next.js; Angular; Vue.js; Svelte; Redux; Tailwind CSS; Bootstrap; Sass; jQuery; Webpack; Vite; WordPress",
    "Node.js; Express.js; NestJS; Django; Flask; FastAPI; Spring Boot; ASP.NET Core; Ruby on Rails; Laravel; PHP; REST APIs; GraphQL; PostgreSQL; MySQL; MongoDB; Redis; Docker; @Web development",
  ],
  mobile: [
    "Swift; Kotlin; React Native; Flutter; SwiftUI; Jetpack Compose; Objective-C; Java; Dart; Android Studio; Xcode; Firebase; SQLite; Appium; REST APIs; GraphQL; Unity",
  ],
  databases: ["SQL; @Database"],
  cloud: ["@Cloud and DevOps; @Configuration management; @Cloud-based management"],
  systems: [
    "Linux; Unix; Windows Server; Bash; PowerShell; Active Directory; VMware; @Operating system",
  ],
  networking: [
    "Networking; Network Security; Wireshark; Nginx; Cloudflare; VMware; Windows Server; Active Directory; Linux; @Network monitoring",
  ],
  architecture: [
    "System Design; Microservices; Distributed Systems; Event-Driven Architecture; Domain-Driven Design; Design Patterns; API Design; Database Design; Data Modeling; REST APIs; GraphQL; gRPC; Serverless; Apache Kafka; Object-Oriented Programming; Functional Programming",
  ],
  basics: [
    "Data Structures; Algorithms; Object-Oriented Programming; Design Patterns; System Design; Distributed Systems; Functional Programming; Database Design; Networking; Linux; API Design; Statistics",
  ],
  ai: [
    "Machine Learning; Deep Learning; Artificial Intelligence; Generative AI; Large Language Models; Natural Language Processing; Computer Vision; PyTorch; TensorFlow; Keras; scikit-learn; Python; Pandas; NumPy; Hugging Face; LangChain; LlamaIndex; Retrieval-Augmented Generation; Prompt Engineering; OpenAI API; MLOps; MLflow; Reinforcement Learning; OpenCV; Jupyter; Statistics; @Data and AI",
  ],
  data: [
    "SQL; Python; Data Analysis; Data Visualization; Microsoft Excel; Power BI; Tableau; Looker; R; Statistics; Pandas; NumPy; ETL; Data Modeling; Data Warehousing; Data Engineering; Snowflake; BigQuery; Databricks; Apache Spark; Apache Airflow; dbt; A/B Testing; Google Analytics; @Data and AI; @Business intelligence",
  ],
  testing: ["@Testing; @Program testing"],
  security: ["@Security; @Network monitoring"],
  tools: ["@Tool"],
  technical: [
    "@Programming language",
    "@Framework or library",
    "@Database",
    "@Cloud and DevOps",
    "@Tool",
  ],
  design: ["@Design; @Video"],
  methods: ["@Ways of working; Jira; Confluence"],
  project: [
    "Project Management; Agile; Scrum; Kanban; Program Management; Stakeholder Management; Risk Management; Budgeting; Requirements Gathering; Change Management; Jira; Microsoft Project; Primavera P6; Asana; Trello; Monday.com; Confluence; @Ways of working; @Project management",
  ],
  product: [
    "Product Management; Roadmapping; User Stories; OKRs; User Research; A/B Testing; Stakeholder Management; Requirements Gathering; Agile; Scrum; Market Research; Data Analysis; Prototyping; Wireframing; Jira; Figma; Google Analytics; SQL; @Ways of working",
  ],
  leadership: [
    "Leadership; People Management; Mentoring; Coaching; Decision Making; Strategic Planning; Stakeholder Management; Change Management; Conflict Resolution; Performance Management; Project Management; Budgeting; Negotiation; Public Speaking; @People and communication",
  ],
  communication: [
    "Communication; Public Speaking; Presentation Skills; Writing; Negotiation; Collaboration; Teamwork; Conflict Resolution; Stakeholder Management; Translation; Public Relations; @People and communication",
  ],
  people: ["@People and communication"],
  hr: [
    "Recruiting; Onboarding; Employee Relations; Performance Management; People Management; Training; Payroll; Conflict Resolution; Communication; Workday; @Human resources",
  ],
  business: [
    "Business Analysis; Strategic Planning; Business Development; Stakeholder Management; Project Management; Financial Analysis; Market Research; Negotiation; Process Improvement; Vendor Management; Risk Management; Microsoft Excel; Microsoft PowerPoint; Power BI; @Finance and business",
  ],
  marketing: ["@Marketing and sales; @Sales and marketing"],
  sales: [
    "Sales; B2B Sales; Lead Generation; Cold Calling; Account Management; Business Development; Negotiation; CRM; Salesforce; HubSpot; Customer Success; Customer Service; Contract Negotiation; Market Research; @Marketing and sales; @Customer relationship management",
  ],
  finance: ["@Finance and business; @Financial analysis"],
  accounting: [
    "Accounting; Bookkeeping; Taxation; Auditing; Payroll; Accounts Payable; Accounts Receivable; Financial Reporting; IFRS; GAAP; GST; QuickBooks; Tally; Xero; SAP FICO; Microsoft Excel; @Finance and business; @Accounting; @Tax preparation",
  ],
  engineering: ["@Engineering; @Computer aided design"],
  manufacturing: [
    "Lean Manufacturing; Quality Control; Preventive Maintenance; CNC Machining; Six Sigma; Lean; GMP; GD&T; Welding; PLC Programming; SCADA; AutoCAD; SolidWorks; Supply Chain Management; Inventory Management; @Computer aided manufacturing; @Engineering",
  ],
  health: ["@Health and science; @Medical"],
  laboratory: [
    "Laboratory Techniques; PCR; HPLC; Cell Culture; Microbiology; Molecular Biology; Bioinformatics; Biostatistics; GMP; Data Collection; Clinical Research; Research; @Health and science",
  ],
  research: [
    "Research; Data Analysis; Data Collection; Statistics; Clinical Research; User Research; Market Research; Biostatistics; SPSS; Stata; SAS; R; Python; MATLAB; Laboratory Techniques; Technical Writing; Writing; Critical Thinking; Presentation Skills",
  ],
  teaching: [
    "Teaching; Curriculum Development; Classroom Management; Training; Mentoring; Coaching; Public Speaking; Presentation Skills; Communication; @Computer based training; @Multi-media educational",
  ],
  writing: [
    "Writing; Editing; Copywriting; Technical Writing; Content Marketing; Documentation; Translation; Research; Search Engine Optimization; Social Media Marketing; WordPress; Microsoft Word; @Word processing; @Desktop publishing",
  ],
};

/** The headings a CV puts its skills under. */
export const SKILL_CATEGORIES: readonly Option[] =
  `Programming Languages|Languages|Frameworks|Frameworks & Libraries|Frontend|Backend|Databases|Cloud|Cloud & DevOps|DevOps|Data & Analytics|Machine Learning|AI & Machine Learning|Tools|Tools & Platforms|Developer Tools|Testing|Security|Mobile|Operating Systems|Networking|Architecture|Methodologies|Design|Design Tools|Software|Technical Skills|Core Skills|Soft Skills|Leadership|Project Management|Product|Business|Marketing|Sales|Finance|Accounting|Engineering|Manufacturing|Laboratory|Clinical Skills|Research|Teaching|Writing|Communication|Certifications|Spoken Languages|Other`
    .split("|")
    .map((value) => ({ value }));

export const COMMON_FIELDS: readonly Option[] = [
  ...listed(
    "Computing",
    `Computer Science|CS; Computer Science and Engineering|CSE; Information Technology|IT; Software Engineering; Data Science; Artificial Intelligence|AI; Artificial Intelligence and Machine Learning|AIML; Computer Applications; Information Systems; Cybersecurity; Computer Engineering; Business Analytics; Human-Computer Interaction|HCI; Game Development`,
  ),
  ...listed(
    "Engineering",
    `Mechanical Engineering; Electrical Engineering; Electronics and Communication Engineering|ECE; Electrical and Electronics Engineering|EEE; Civil Engineering; Chemical Engineering; Aerospace Engineering; Biomedical Engineering; Biotechnology; Industrial Engineering; Instrumentation Engineering; Mechatronics; Robotics; Production Engineering; Automobile Engineering; Materials Science; Metallurgical Engineering; Petroleum Engineering; Mining Engineering; Environmental Engineering; Telecommunications Engineering; VLSI Design; Structural Engineering; Textile Engineering`,
  ),
  ...listed(
    "Business",
    `Business Administration; Commerce; Finance; Accounting; Accounting and Finance; Marketing; Economics; Human Resources|HR; Human Resource Management; International Business; Operations Management; Supply Chain Management; Management; Entrepreneurship; Banking; Hospitality Management; Hotel Management; Tourism; Real Estate; Public Administration; Project Management`,
  ),
  ...listed(
    "Science and mathematics",
    `Mathematics; Statistics; Physics; Chemistry; Biology; Microbiology; Biochemistry; Applied Mathematics; Environmental Science; Geology; Genetics; Neuroscience; Agriculture; Food Technology; Zoology; Botany; Geography`,
  ),
  ...listed(
    "Health",
    `Medicine; Nursing; Pharmacy; Dentistry; Public Health; Physiotherapy; Psychology; Nutrition; Veterinary Medicine; Health Administration; Occupational Therapy; Medical Laboratory Technology`,
  ),
  ...listed(
    "Arts, law and society",
    `English; English Literature; Law; Political Science; International Relations; Sociology; History; Philosophy; Education; Journalism; Mass Communication; Communication; Media Studies; Linguistics; Anthropology; Social Work; Architecture; Urban Planning; Graphic Design; Fine Arts; Fashion Design; Interior Design; Industrial Design; Film Studies; Music; Criminology; Theology; Library Science; Liberal Arts`,
  ),
  ...listed(
    "School",
    `Science; Arts; Humanities; Physics, Chemistry and Mathematics|PCM|MPC; Physics, Chemistry and Biology|PCB|BiPC; General Studies`,
  ),
];

/** The certificates people list most, each with who gives it. */
export const COMMON_CERTIFICATES: readonly Option[] = [
  ...listed(
    "Amazon Web Services",
    `AWS Certified Cloud Practitioner|CLF-C02; AWS Certified AI Practitioner|AIF-C01; AWS Certified Solutions Architect – Associate|SAA-C03; AWS Certified Solutions Architect – Professional|SAP-C02; AWS Certified Developer – Associate|DVA-C02; AWS Certified SysOps Administrator – Associate|SOA-C02|CloudOps Engineer; AWS Certified DevOps Engineer – Professional|DOP-C02; AWS Certified Data Engineer – Associate|DEA-C01; AWS Certified Machine Learning Engineer – Associate|MLA-C01; AWS Certified Machine Learning – Specialty|MLS-C01; AWS Certified Security – Specialty|SCS-C02; AWS Certified Advanced Networking – Specialty|ANS-C01`,
  ),
  ...listed(
    "Google Cloud",
    `Google Cloud Certified Cloud Digital Leader|GCP; Google Cloud Certified Associate Cloud Engineer|GCP|ACE; Google Cloud Certified Professional Cloud Architect|GCP|PCA; Google Cloud Certified Professional Data Engineer|GCP; Google Cloud Certified Professional Cloud Developer|GCP; Google Cloud Certified Professional Cloud DevOps Engineer|GCP; Google Cloud Certified Professional Cloud Security Engineer|GCP; Google Cloud Certified Professional Machine Learning Engineer|GCP`,
  ),
  ...listed(
    "Google",
    `Google Data Analytics Certificate; Google Advanced Data Analytics Certificate; Google Project Management Certificate; Google UX Design Certificate; Google IT Support Certificate; Google Cybersecurity Certificate; Google Digital Marketing & E-commerce Certificate; Google Ads Search Certification; Google Analytics Certification`,
  ),
  ...listed(
    "Microsoft",
    `Microsoft Certified: Azure Fundamentals|AZ-900; Microsoft Certified: Azure Administrator Associate|AZ-104; Microsoft Certified: Azure Developer Associate|AZ-204; Microsoft Certified: Azure Solutions Architect Expert|AZ-305; Microsoft Certified: DevOps Engineer Expert|AZ-400; Microsoft Certified: Azure Security Engineer Associate|AZ-500; Microsoft Certified: Azure AI Fundamentals|AI-900|AI-901; Microsoft Certified: Azure AI Engineer Associate|AI-102; Microsoft Certified: Azure Data Fundamentals|DP-900; Microsoft Certified: Azure Data Scientist Associate|DP-100; Microsoft Certified: Fabric Data Engineer Associate|DP-700; Microsoft Certified: Power BI Data Analyst Associate|PL-300; Microsoft Certified: Security, Compliance, and Identity Fundamentals|SC-900; Microsoft Certified: Security Operations Analyst Associate|SC-200`,
  ),
  ...listed(
    "Cloud Native Computing Foundation",
    `Certified Kubernetes Administrator|CKA; Certified Kubernetes Application Developer|CKAD; Certified Kubernetes Security Specialist|CKS; Kubernetes and Cloud Native Associate|KCNA`,
  ),
  ...listed(
    "HashiCorp",
    `HashiCorp Certified: Terraform Associate; HashiCorp Certified: Vault Associate`,
  ),
  ...listed(
    "Cisco",
    `Cisco Certified Network Associate|CCNA; Cisco Certified Network Professional Enterprise|CCNP; Cisco Certified Internetwork Expert|CCIE; Cisco Certified CyberOps Associate; Cisco Certified DevNet Associate`,
  ),
  ...listed(
    "CompTIA",
    `CompTIA A+; CompTIA Network+; CompTIA Security+; CompTIA Linux+; CompTIA Cloud+; CompTIA CySA+; CompTIA PenTest+; CompTIA SecurityX|CASP+; CompTIA Data+; CompTIA Project+; CompTIA Server+`,
  ),
  ...listed(
    "ISC2",
    `Certified Information Systems Security Professional|CISSP; Certified in Cybersecurity|CC; Certified Cloud Security Professional|CCSP; Systems Security Certified Practitioner|SSCP`,
  ),
  ...listed(
    "ISACA",
    `Certified Information Systems Auditor|CISA; Certified Information Security Manager|CISM; Certified in Risk and Information Systems Control|CRISC; Certified in the Governance of Enterprise IT|CGEIT; COBIT Foundation`,
  ),
  ...listed(
    "EC-Council",
    `Certified Ethical Hacker|CEH; Computer Hacking Forensic Investigator|CHFI`,
  ),
  ...listed(
    "OffSec",
    `Offensive Security Certified Professional|OSCP; OffSec Web Expert|OSWE; OffSec Experienced Penetration Tester|OSEP`,
  ),
  ...listed(
    "GIAC",
    `GIAC Security Essentials|GSEC; GIAC Certified Incident Handler|GCIH; GIAC Penetration Tester|GPEN`,
  ),
  ...listed(
    "Red Hat",
    `Red Hat Certified System Administrator|RHCSA; Red Hat Certified Engineer|RHCE; Red Hat Certified Specialist in OpenShift Administration`,
  ),
  ...listed(
    "Oracle",
    `Oracle Certified Professional: Java SE Developer|OCPJP|OCP; Oracle Certified Associate: Java SE Programmer|OCA|OCAJP; Oracle Cloud Infrastructure Foundations Associate|OCI; Oracle Cloud Infrastructure Architect Associate|OCI; Oracle Database SQL Certified Associate`,
  ),
  ...listed(
    "Salesforce",
    `Salesforce Certified Administrator|ADM-201; Salesforce Certified Platform Developer I|PD1; Salesforce Certified Platform Developer II|PD2; Salesforce Certified Sales Cloud Consultant; Salesforce Certified Application Architect; Salesforce Certified Marketing Cloud Administrator`,
  ),
  ...listed(
    "Databricks",
    `Databricks Certified Data Engineer Associate; Databricks Certified Data Engineer Professional; Databricks Certified Machine Learning Associate; Databricks Certified Associate Developer for Apache Spark`,
  ),
  ...listed(
    "Snowflake",
    `SnowPro Core Certification; SnowPro Advanced: Architect; SnowPro Advanced: Data Engineer`,
  ),
  ...listed("Tableau", `Tableau Desktop Specialist; Tableau Certified Data Analyst`),
  ...listed(
    "ServiceNow",
    `ServiceNow Certified System Administrator|CSA; ServiceNow Certified Application Developer|CAD`,
  ),
  ...listed(
    "SAP",
    `SAP Certified Associate – SAP S/4HANA Financial Accounting; SAP Certified Associate – Back-End Developer – ABAP Cloud; SAP Certified Associate – SAP S/4HANA Sourcing and Procurement`,
  ),
  ...listed("MongoDB", `MongoDB Associate Developer; MongoDB Associate Database Administrator`),
  ...listed(
    "NVIDIA",
    `NVIDIA-Certified Associate: Generative AI LLMs; NVIDIA-Certified Associate: AI Infrastructure and Operations`,
  ),
  ...listed(
    "DeepLearning.AI",
    `Deep Learning Specialization; Machine Learning Specialization; TensorFlow Developer Professional Certificate`,
  ),
  ...listed(
    "Meta",
    `Meta Front-End Developer Professional Certificate; Meta Back-End Developer Professional Certificate; Meta Certified Digital Marketing Associate`,
  ),
  ...listed(
    "IBM",
    `IBM Data Science Professional Certificate; IBM Data Analyst Professional Certificate; IBM AI Engineering Professional Certificate`,
  ),
  ...listed(
    "Project Management Institute",
    `Project Management Professional|PMP; Certified Associate in Project Management|CAPM; PMI Agile Certified Practitioner|PMI-ACP; PMI Professional in Business Analysis|PMI-PBA; Program Management Professional|PgMP`,
  ),
  ...listed(
    "Scrum Alliance",
    `Certified ScrumMaster|CSM; Certified Scrum Product Owner|CSPO; Advanced Certified ScrumMaster|A-CSM; Certified Scrum Developer|CSD`,
  ),
  ...listed(
    "Scrum.org",
    `Professional Scrum Master I|PSM I; Professional Scrum Master II|PSM II; Professional Scrum Product Owner I|PSPO I`,
  ),
  ...listed(
    "Scaled Agile",
    `Certified SAFe Agilist|SAFe; Certified SAFe Scrum Master|SAFe; Certified SAFe Practitioner|SAFe`,
  ),
  ...listed(
    "PeopleCert",
    `PRINCE2 Foundation; PRINCE2 Practitioner; ITIL 4 Foundation|ITIL; ITIL 4 Managing Professional|ITIL`,
  ),
  ...listed(
    "IIBA",
    `Certified Business Analysis Professional|CBAP; Entry Certificate in Business Analysis|ECBA`,
  ),
  ...listed(
    "ASQ",
    `Certified Six Sigma Black Belt|CSSBB; Certified Six Sigma Green Belt|CSSGB; Certified Quality Engineer|CQE; Certified Manager of Quality|CMQ/OE`,
  ),
  ...listed(
    "IASSC",
    `Lean Six Sigma Green Belt; Lean Six Sigma Black Belt; Lean Six Sigma Yellow Belt`,
  ),
  ...listed(
    "ISTQB",
    `ISTQB Certified Tester Foundation Level|CTFL; ISTQB Advanced Level Test Automation Engineering|CTAL; ISTQB Advanced Level Test Analyst|CTAL`,
  ),
  ...listed(
    "ASCM",
    `Certified in Planning and Inventory Management|CPIM|APICS; Certified Supply Chain Professional|CSCP|APICS; Certified in Logistics, Transportation and Distribution|CLTD|APICS`,
  ),
  ...listed("ISM", `Certified Professional in Supply Management|CPSM`),
  ...listed(
    "CFA Institute",
    `Chartered Financial Analyst|CFA; CFA Level I; CFA Level II; CFA Level III; Investment Foundations Certificate`,
  ),
  ...listed("GARP", `Financial Risk Manager|FRM; Sustainability and Climate Risk|SCR`),
  ...listed(
    "ACCA",
    `Association of Chartered Certified Accountants|ACCA; Diploma in International Financial Reporting|DipIFR`,
  ),
  ...listed("ICAI", `Chartered Accountant|CA`),
  ...listed("AICPA", `Certified Public Accountant|CPA`),
  ...listed("CIMA", `Chartered Global Management Accountant|CGMA|CIMA`),
  ...listed("IMA", `Certified Management Accountant|CMA`),
  ...listed("Institute of Internal Auditors", `Certified Internal Auditor|CIA`),
  ...listed("ACFE", `Certified Fraud Examiner|CFE`),
  ...listed("ACAMS", `Certified Anti-Money Laundering Specialist|CAMS`),
  ...listed("CFP Board", `Certified Financial Planner|CFP`),
  ...listed("ICSI", `Company Secretary|CS`),
  ...listed(
    "NISM",
    `NISM Series VIII: Equity Derivatives Certification; NISM Series XV: Research Analyst Certification`,
  ),
  ...listed(
    "SHRM",
    `SHRM Certified Professional|SHRM-CP; SHRM Senior Certified Professional|SHRM-SCP`,
  ),
  ...listed(
    "HRCI",
    `Professional in Human Resources|PHR; Senior Professional in Human Resources|SPHR; Associate Professional in Human Resources|aPHR`,
  ),
  ...listed(
    "CIPD",
    `CIPD Level 3 Foundation Certificate; CIPD Level 5 Associate Diploma; CIPD Level 7 Advanced Diploma`,
  ),
  ...listed(
    "HubSpot Academy",
    `HubSpot Inbound Marketing Certification; HubSpot Content Marketing Certification; HubSpot Email Marketing Certification`,
  ),
  ...listed(
    "IAPP",
    `Certified Information Privacy Professional|CIPP/E|CIPP/US; Certified Information Privacy Manager|CIPM; Certified Information Privacy Technologist|CIPT`,
  ),
  ...listed(
    "NEBOSH",
    `NEBOSH National General Certificate; NEBOSH International General Certificate|IGC`,
  ),
  ...listed("OSHA", `OSHA 10-Hour; OSHA 30-Hour`),
  ...listed("IOSH", `IOSH Managing Safely`),
  ...listed(
    "U.S. Green Building Council",
    `LEED Green Associate|LEED; LEED AP Building Design + Construction|LEED`,
  ),
  ...listed("NCEES", `Fundamentals of Engineering|FE|EIT; Professional Engineer|PE`),
  ...listed(
    "Autodesk",
    `Autodesk Certified Professional: AutoCAD for Design and Drafting; Autodesk Certified Professional: Revit for Architectural Design; Autodesk Certified User: AutoCAD`,
  ),
  ...listed(
    "Dassault Systèmes",
    `Certified SOLIDWORKS Associate|CSWA; Certified SOLIDWORKS Professional|CSWP`,
  ),
  ...listed(
    "American Heart Association",
    `Basic Life Support|BLS; Advanced Cardiovascular Life Support|ACLS; Pediatric Advanced Life Support|PALS; Heartsaver First Aid CPR AED|CPR`,
  ),
  ...listed("NCSBN", `NCLEX-RN|Registered Nurse; NCLEX-PN`),
  ...listed(
    "ACRP",
    `Certified Clinical Research Coordinator|CCRC; Certified Clinical Research Associate|CCRA`,
  ),
  ...listed("AAPC", `Certified Professional Coder|CPC`),
  ...listed(
    "Cambridge English",
    `CELTA|Certificate in Teaching English to Speakers of Other Languages; DELTA; C1 Advanced|CAE; C2 Proficiency|CPE`,
  ),
  ...listed("Trinity College London", `CertTESOL|TESOL`),
  ...listed("IELTS", `IELTS Academic; IELTS General Training`),
  ...listed("ETS", `TOEFL iBT|TOEFL; GRE General Test|GRE; TOEIC`),
  ...listed("GMAC", `GMAT`),
  ...listed("Goethe-Institut", `Goethe-Zertifikat B1; Goethe-Zertifikat B2; Goethe-Zertifikat C1`),
  ...listed("France Éducation international", `DELF B1; DELF B2; DALF C1; DALF C2`),
  ...listed("Instituto Cervantes", `DELE B1; DELE B2; DELE C1`),
  ...listed("Japan Foundation", `JLPT N1; JLPT N2; JLPT N3; JLPT N4; JLPT N5`),
  ...listed("Chinese Testing International", `HSK 4; HSK 5; HSK 6`),
  ...listed("National Institute for International Education", `TOPIK II`),
  ...listed("National Testing Agency", `UGC NET; GATE|Graduate Aptitude Test in Engineering`),
];

/** Employers the public list has under a longer name, or not at all. */
export const COMMON_COMPANIES: readonly Option[] = listed(
  "",
  `Meta|Meta Platforms|Facebook; Samsung|Samsung Electronics; Sony; LinkedIn; PayPal; Tata Consultancy Services|TCS; JPMorgan Chase|JP Morgan|JPMC; Boston Consulting Group|BCG; Procter & Gamble|P&G; Amazon Web Services|AWS; Hewlett Packard Enterprise|HPE; Larsen & Toubro|L&T; Oracle|Oracle Corporation; Spotify; PwC|PricewaterhouseCoopers; EY|Ernst & Young; Cognizant|Cognizant Technology Solutions; HCLTech|HCL Technologies; Tech Mahindra; Zoho|Zoho Corporation; Freshworks; Bosch|Robert Bosch; Canva; Notion; Figma; Postman; Rippling; Linear; Supabase; Vercel; CRED; Meesho; Groww; Zepto; Dream11; BrowserStack; Chargebee; Careem; Deel; Remote; Ramp; Brex; Plaid; Airtable; Miro; HashiCorp; Confluent; Elastic; Grafana Labs; Scale AI; Perplexity; Mistral AI; Cohere; ElevenLabs; Cursor|Anysphere; Self-employed; Freelance`,
).map(({ detail: _, ...option }) => option);

/** The employers a blank company box lists first, by the name the list has for each. */
export const WELL_KNOWN_EMPLOYERS: readonly string[] =
  `Google; Microsoft; Amazon; Apple; Meta; Netflix; Nvidia; Tesla; IBM; Intel; Adobe; Salesforce; Oracle; Uber; Airbnb; Stripe; OpenAI; Anthropic; Tata Consultancy Services; Infosys; Wipro; Accenture; Deloitte; Capgemini; Cognizant; HCLTech; Flipkart; Swiggy; Zomato; Razorpay; PhonePe; Paytm; Atlassian; Shopify; Spotify; SAP; Siemens; Samsung; Sony; Cisco; Qualcomm; Dell; HP; LinkedIn; PayPal; Visa; Mastercard; JPMorgan Chase; Goldman Sachs; Morgan Stanley; McKinsey & Company; Boston Consulting Group; PwC; EY; KPMG; Walmart; Unilever; Procter & Gamble; Self-employed; Freelance`.split(
    "; ",
  );

/** Degrees and school certificates, as CVs write them, with the short forms people type. */
export const DEGREES: readonly Option[] = [
  ...listed(
    "Bachelor's",
    `Bachelor of Technology|B.Tech|BTech; Bachelor of Engineering|B.E.|BE|BEng; Bachelor of Science|B.Sc.|BSc|BS; Bachelor of Arts|B.A.|BA|AB; Bachelor of Commerce|B.Com|BCom; Bachelor of Business Administration|BBA; Bachelor of Computer Applications|BCA; Bachelor of Computer Science|BCS|BCompSc; Bachelor of Information Technology|BIT|BInfTech; Bachelor of Economics|BEc; Bachelor of Accounting|BAcc; Bachelor of Management Studies|BMS; Bachelor of Architecture|B.Arch|BArch; Bachelor of Design|B.Des|BDes; Bachelor of Fine Arts|BFA; Bachelor of Music|BMus; Bachelor of Education|B.Ed|BEd; Bachelor of Laws|LL.B.|LLB; Bachelor of Nursing|BN|BNurs; Bachelor of Science in Nursing|BSN; Bachelor of Pharmacy|B.Pharm|BPharm; Bachelor of Physiotherapy|BPT; Bachelor of Medicine, Bachelor of Surgery|MBBS|MBChB; Bachelor of Dental Surgery|BDS; Bachelor of Veterinary Science|BVSc; Bachelor of Social Work|BSW; Bachelor of Journalism|BJ; Bachelor of Hotel Management|BHM; Bachelor of Applied Science|BASc; Bachelor of Vocation|B.Voc; Bachelor's degree|Bachelors|Undergraduate degree|Licence|Laurea; Bachelor's degree (Honours)|Honours|Hons`,
  ),
  ...listed(
    "Master's",
    `Master of Technology|M.Tech|MTech; Master of Engineering|M.E.|ME|MEng; Master of Science|M.Sc.|MSc|MS; Master of Arts|M.A.|MA; Master of Business Administration|MBA; Executive MBA|EMBA; Post Graduate Diploma in Management|PGDM; Master of Computer Applications|MCA; Master of Commerce|M.Com|MCom; Master of Finance|MFin; Master of Management|MiM|MMgt; Master of Public Administration|MPA; Master of Public Policy|MPP; Master of Public Health|MPH; Master of Architecture|M.Arch|MArch; Master of Design|M.Des|MDes; Master of Fine Arts|MFA; Master of Education|M.Ed|MEd; Master of Laws|LL.M.|LLM; Master of Pharmacy|M.Pharm|MPharm; Master of Social Work|MSW; Master of Nursing|MN|MSN; Master of Research|MRes; Master of Philosophy|M.Phil|MPhil; Master's degree|Masters|Postgraduate degree|Magister; Integrated Master's degree|Dual degree; Diplom-Ingenieur|Dipl.-Ing.`,
  ),
  ...listed(
    "Doctorate",
    `Doctor of Philosophy|Ph.D.|PhD|DPhil|Doctorate; Doctor of Medicine|M.D.|MD; Doctor of Business Administration|DBA; Doctor of Education|Ed.D.|EdD; Doctor of Engineering|EngD|Dr.-Ing.; Doctor of Science|D.Sc.|DSc; Juris Doctor|J.D.|JD; Doctor of Pharmacy|Pharm.D.|PharmD; Doctor of Dental Surgery|DDS; Doctor of Veterinary Medicine|DVM; Doctor of Nursing Practice|DNP; Master of Surgery|MS`,
  ),
  ...listed(
    "Diploma or certificate",
    `Diploma; Diploma in Engineering|Polytechnic; Advanced Diploma; Postgraduate Diploma|PGDip|PG Diploma; Postgraduate Certificate|PGCert; Postgraduate Certificate in Education|PGCE; Graduate Certificate; Associate degree|Associates; Associate of Arts|AA; Associate of Science|AS; Associate of Applied Science|AAS; Foundation degree|FdA|FdSc; Higher National Diploma|HND; Higher National Certificate|HNC; Brevet de technicien supérieur|BTS; Industrial Training Institute certificate|ITI; Vocational training|Ausbildung|Apprenticeship; Bootcamp certificate|Coding bootcamp; Professional certificate|Certificate`,
  ),
  ...listed(
    "School",
    `High School Diploma|High school|Secondary school; GED; A-levels|A Level|GCE Advanced Level; GCSE; International Baccalaureate Diploma|IB; Higher Secondary Certificate|HSC|Class XII|12th|Intermediate; Secondary School Certificate|SSC|Class X|10th; Abitur; Baccalauréat|Bac; Matura; Scottish Highers|Highers`,
  ),
];

/** Who gives certificates, apart from the ones above. */
const COURSE_SITES = `Coursera|Udemy|edX|Udacity|LinkedIn Learning|Pluralsight|DataCamp|Codecademy|freeCodeCamp|HackerRank|Khan Academy|FutureLearn|Skillshare|Simplilearn|Great Learning|upGrad|Scaler|GeeksforGeeks|NPTEL|SWAYAM|Google Digital Garage|Meta Blueprint|Linux Foundation|Alison|Interaction Design Foundation|Harvard Online|MITx|Stanford Online|IIT Madras|IIT Bombay|GitHub|Stripe|Atlassian|UiPath|Automation Anywhere|Docker|JetBrains|Unity|Epic Games|Adobe|Zoho|Tally Education|Red Cross|St John Ambulance`;
export const ISSUERS: readonly Option[] = [
  ...new Set([...COMMON_CERTIFICATES.map(({ detail = "" }) => detail), ...COURSE_SITES.split("|")]),
].map((value) => ({ value }));
