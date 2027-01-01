/**
 * The commonest skills across professions, under the names people use. The profile page's dropdown
 * lists them first, and a job's fit counts the ones its posting requires that the CV has
 * (`src/lib/job-fit.ts`). Pure data. One entry a line: the name, then other names it is found by.
 */
export interface ListedSkill {
  value: string;
  /** What kind of skill it is. */
  detail: string;
  /** Other names for it, separated by "|". */
  also?: string;
}

/** Each entry of `text` as one of `detail`'s kind: "SQL|Structured Query Language". */
export const listed = (detail: string, text: string): ListedSkill[] =>
  text
    .trim()
    .split(/\s*;\s*/)
    .map((entry) => {
      const [value = "", ...also] = entry.split("|");
      return { value, detail, ...(also.length > 0 ? { also: also.join("|") } : {}) };
    });

/** What a skill is, which is also the heading most people file it under. */
export const COMMON_SKILLS: readonly ListedSkill[] = [
  ...listed(
    "Programming language",
    `Python; JavaScript|JS; TypeScript|TS; Java; SQL|Structured Query Language; C++|CPP; C#|C Sharp; Go|Golang; Rust; C; PHP; Ruby; Kotlin; Swift; Scala; R; Dart; Bash|Shell scripting; PowerShell; MATLAB; Perl; Objective-C; Elixir; Haskell; Clojure; Erlang; Julia; Lua; Groovy; Solidity; VBA|Visual Basic for Applications; COBOL; Fortran; ABAP; Apex; Assembly; PL/SQL; T-SQL|Transact-SQL; Verilog; SystemVerilog; VHDL; HTML|HTML5; CSS|CSS3; Sass|SCSS`,
  ),
  ...listed(
    "Framework or library",
    `React|ReactJS|React.js; Node.js|NodeJS; Next.js|NextJS; Angular; Vue.js|VueJS; Svelte; Express.js|ExpressJS; NestJS; Django; Flask; FastAPI; Spring Boot; Spring Framework; Hibernate; .NET|Dotnet; ASP.NET Core; Ruby on Rails|Rails; Laravel; React Native; Flutter; SwiftUI; Jetpack Compose; Redux; GraphQL; REST APIs|RESTful APIs; gRPC; Tailwind CSS; Bootstrap; jQuery; Three.js; D3.js; Electron; Qt; Unity; Unreal Engine; WebSockets; Prisma; Nuxt; Remix; Astro`,
  ),
  ...listed(
    "Data and AI",
    `Machine Learning|ML; Deep Learning; Artificial Intelligence|AI; Generative AI|GenAI; Large Language Models|LLMs|LLM; Natural Language Processing|NLP; Computer Vision; PyTorch; TensorFlow; Keras; scikit-learn|sklearn; Pandas; NumPy; SciPy; Hugging Face; LangChain; LlamaIndex; Retrieval-Augmented Generation|RAG; Prompt Engineering; OpenAI API; Data Analysis; Data Visualization; Data Engineering; Data Modeling; Data Warehousing; ETL|Extract Transform Load; Apache Spark|PySpark; Apache Airflow; Apache Kafka; Apache Flink; Hadoop; Hive; Databricks; Snowflake; dbt; BigQuery; Amazon Redshift; Power BI; Tableau; Looker; Metabase; Statistics; A/B Testing|Experimentation; Time Series Analysis; Reinforcement Learning; MLOps; MLflow; OpenCV; Jupyter; Web Scraping; SAS; SPSS; Stata`,
  ),
  ...listed(
    "Cloud and DevOps",
    `AWS|Amazon Web Services; Microsoft Azure|Azure; Google Cloud|GCP|Google Cloud Platform; Docker; Kubernetes|K8s; Terraform; Ansible; Jenkins; GitHub Actions; GitLab CI/CD; CI/CD|Continuous Integration|Continuous Delivery; Linux; Unix; Nginx; Apache HTTP Server; Helm; Argo CD; Prometheus; Grafana; Datadog; Splunk; Elasticsearch|ELK Stack; New Relic; Amazon EC2|EC2; Amazon S3|S3; AWS Lambda; Serverless; CloudFormation; Pulumi; Azure DevOps; OpenShift; Istio; Vercel; Cloudflare; Microservices; Distributed Systems; System Design; Site Reliability Engineering|SRE; Networking|TCP/IP; VMware; Windows Server; Active Directory`,
  ),
  ...listed(
    "Database",
    `PostgreSQL|Postgres; MySQL; MongoDB; Redis; Microsoft SQL Server|MSSQL; Oracle Database; SQLite; Amazon DynamoDB; Cassandra; MariaDB; Neo4j; Firebase; Supabase; ClickHouse; Pinecone; pgvector; NoSQL; Database Design`,
  ),
  ...listed(
    "Tool",
    `Git; GitHub; GitLab; Bitbucket; Jira; Confluence; Postman; Visual Studio Code|VS Code; IntelliJ IDEA; Visual Studio; Xcode; Android Studio; Webpack; Vite; npm; Maven; Gradle; Notion; Slack; Asana; Trello; Monday.com; Microsoft Excel|Excel; Microsoft Word; Microsoft PowerPoint|PowerPoint; Microsoft Office; Microsoft Teams; Google Sheets; Google Workspace|G Suite; Microsoft Project; Microsoft Visio; SharePoint; Airtable; Zapier`,
  ),
  ...listed(
    "Testing",
    `Unit Testing; Test Automation; Selenium; Cypress; Playwright; Jest; Vitest; JUnit; pytest; Appium; JMeter; k6; Manual Testing; Regression Testing; Performance Testing; API Testing; Test-Driven Development|TDD; Cucumber`,
  ),
  ...listed(
    "Security",
    `Cybersecurity; Information Security; Network Security; Application Security|AppSec; Cloud Security; Penetration Testing|Pentesting; Vulnerability Assessment; Threat Modeling; Incident Response; SIEM; OWASP; Burp Suite; Wireshark; Metasploit; Nmap; Identity and Access Management|IAM; OAuth; Encryption|Cryptography; ISO 27001; SOC 2; GDPR; HIPAA`,
  ),
  ...listed(
    "Design",
    `Figma; Sketch; Adobe XD; Adobe Photoshop|Photoshop; Adobe Illustrator|Illustrator; Adobe InDesign|InDesign; Adobe After Effects|After Effects; Adobe Premiere Pro|Premiere Pro; Final Cut Pro; DaVinci Resolve; Canva; User Research; Wireframing; Prototyping; Design Systems; User Experience Design|UX Design; User Interface Design|UI Design; Interaction Design; Usability Testing; Accessibility|WCAG|a11y; Typography; Branding; Graphic Design; Motion Graphics; Blender; Maya; Cinema 4D; 3D Modeling; Video Editing; Photography; Illustration; Framer; Webflow`,
  ),
  ...listed(
    "Ways of working",
    `Agile; Scrum; Kanban; Project Management; Product Management; Program Management; Stakeholder Management; Roadmapping; Requirements Gathering; User Stories; OKRs; Risk Management; Change Management; Budgeting; Lean; Six Sigma; Process Improvement; Technical Writing; Documentation; Code Review; Object-Oriented Programming|OOP; Data Structures; Algorithms; Design Patterns; Functional Programming; Domain-Driven Design|DDD; Event-Driven Architecture; API Design; Business Analysis; Strategic Planning; Vendor Management; Quality Assurance`,
  ),
  ...listed(
    "Marketing and sales",
    `Search Engine Optimization|SEO; Search Engine Marketing|SEM; Google Analytics; Google Ads; Meta Ads|Facebook Ads; Content Marketing; Social Media Marketing; Email Marketing; Copywriting; Marketing Automation; HubSpot; Salesforce; Marketo; Mailchimp; Market Research; Brand Management; Public Relations; Growth Marketing; Lead Generation; Sales; B2B Sales; Cold Calling; Account Management; CRM|Customer Relationship Management; Negotiation; Customer Success; Customer Service; Business Development; Ecommerce|E-commerce; Shopify; WordPress; Event Planning`,
  ),
  ...listed(
    "Finance and business",
    `Accounting; Financial Analysis; Financial Modeling; Financial Reporting; Forecasting; Bookkeeping; Auditing; Taxation; Payroll; Accounts Payable; Accounts Receivable; IFRS; GAAP; GST; Valuation; Investment Analysis; Bloomberg Terminal; QuickBooks; Tally|TallyPrime; Xero; SAP; SAP FICO; Oracle ERP; NetSuite; Workday; Credit Analysis; Compliance; Anti-Money Laundering|AML; Know Your Customer|KYC; Procurement; Supply Chain Management; Inventory Management; Logistics; Contract Negotiation; Data Entry`,
  ),
  ...listed(
    "People and communication",
    `Communication; Leadership; Teamwork; Problem Solving; Time Management; Critical Thinking; Public Speaking; Presentation Skills; Mentoring; Coaching; Collaboration; Adaptability; Decision Making; Conflict Resolution; Attention to Detail; Creativity; Analytical Thinking; Organization; Emotional Intelligence; People Management; Recruiting|Talent Acquisition; Onboarding; Employee Relations; Performance Management; Training; Teaching; Curriculum Development; Classroom Management; Translation; Research; Writing; Editing`,
  ),
  ...listed(
    "Engineering",
    `AutoCAD; SolidWorks; CATIA; Autodesk Revit|Revit; Autodesk Inventor; Fusion 360; ANSYS; Finite Element Analysis|FEA; Computational Fluid Dynamics|CFD; Creo; Simulink; LabVIEW; PLC Programming; SCADA; Embedded Systems; Microcontrollers; Arduino; Raspberry Pi; FPGA; PCB Design; Altium Designer; Circuit Design; Robotics; ROS|Robot Operating System; Internet of Things|IoT; CNC Machining; GD&T; HVAC; BIM|Building Information Modeling; STAAD.Pro; ETABS; Primavera P6; Quantity Surveying; ArcGIS; QGIS; Lean Manufacturing; Preventive Maintenance; Quality Control; Welding; Electrical Wiring`,
  ),
  ...listed(
    "Health and science",
    `Patient Care; Nursing; Clinical Research; Electronic Health Records|EHR|EMR; Medical Coding; Medical Billing; Medical Terminology; First Aid; CPR; Basic Life Support|BLS; Phlebotomy; Pharmacology; Infection Control; Good Clinical Practice|GCP; GMP|Good Manufacturing Practice; Pharmacovigilance; Regulatory Affairs; Laboratory Techniques; PCR; HPLC; Cell Culture; Microbiology; Molecular Biology; Bioinformatics; Biostatistics; Data Collection; Counseling; Physiotherapy; Nutrition`,
  ),
];
