/**
 * The job titles most people look for, by field and the commonest first, and the words for roles to
 * avoid. The public lists follow them (`lists.ts`). Levels ("Senior") aren't written with each title:
 * `title-search.ts` puts one in front when it is typed.
 */
import type { Option } from "./match";

const TITLES_BY_FIELD = {
  Software: `Software Engineer|Software Developer|Backend Engineer|Frontend Engineer|Full Stack Engineer|Backend Developer|Frontend Developer|Full Stack Developer|Web Developer|Mobile Engineer|Mobile Developer|Android Developer|iOS Developer|React Native Developer|Flutter Developer|Java Developer|Python Developer|JavaScript Developer|TypeScript Developer|React Developer|Angular Developer|Node.js Developer|Go Developer|Rust Developer|C++ Developer|C# Developer|.NET Developer|PHP Developer|Ruby on Rails Developer|Scala Developer|Kotlin Developer|WordPress Developer|Shopify Developer|Salesforce Developer|ServiceNow Developer|SAP ABAP Developer|Embedded Software Engineer|Firmware Engineer|Systems Engineer|Game Developer|Unity Developer|Unreal Engine Developer|Graphics Engineer|Compiler Engineer|Blockchain Developer|Smart Contract Engineer|API Developer|Integration Engineer|Forward Deployed Engineer|Solutions Architect|Software Architect|Enterprise Architect|Technical Architect|Engineering Manager|Tech Lead|Director of Engineering|VP of Engineering|Chief Technology Officer|Founding Engineer|Developer Advocate|Developer Relations Engineer`,
  "Quality and testing": `QA Engineer|QA Analyst|Test Engineer|Software Development Engineer in Test|Automation Test Engineer|Manual Tester|Performance Test Engineer|QA Lead|Quality Assurance Manager`,
  "Cloud and infrastructure": `DevOps Engineer|Site Reliability Engineer|Platform Engineer|Cloud Engineer|Cloud Architect|Infrastructure Engineer|Systems Administrator|Linux Administrator|Network Engineer|Network Administrator|Database Administrator|Database Engineer|Kubernetes Engineer|Release Engineer|Build Engineer|Production Engineer|Storage Engineer|IT Manager|IT Administrator|IT Support Specialist|IT Support Engineer|Help Desk Technician|Desktop Support Engineer|Technical Support Engineer|Data Center Technician|IT Project Manager`,
  Security: `Security Engineer|Cybersecurity Analyst|Information Security Analyst|Security Analyst|SOC Analyst|Penetration Tester|Application Security Engineer|Cloud Security Engineer|Security Architect|Security Consultant|Threat Intelligence Analyst|Incident Response Analyst|Identity and Access Management Engineer|GRC Analyst|Information Security Manager|Chief Information Security Officer`,
  "Data and AI": `Data Engineer|Data Scientist|Data Analyst|Machine Learning Engineer|AI Engineer|Applied Scientist|Research Scientist|Research Engineer|MLOps Engineer|Analytics Engineer|Business Intelligence Analyst|Business Intelligence Developer|Data Architect|Database Developer|ETL Developer|Computer Vision Engineer|NLP Engineer|Deep Learning Engineer|Prompt Engineer|Quantitative Analyst|Quantitative Researcher|Statistician|Decision Scientist|Product Analyst|Marketing Analyst|Data Governance Analyst|Data Quality Analyst|Head of Data|Data Science Manager|Data Annotator|Bioinformatics Scientist`,
  "Product and design": `Product Manager|Technical Product Manager|Product Owner|Group Product Manager|Associate Product Manager|Growth Product Manager|Director of Product|Chief Product Officer|Product Designer|UX Designer|UI Designer|UX Researcher|UX Writer|Interaction Designer|Visual Designer|Graphic Designer|Web Designer|Motion Designer|Brand Designer|Industrial Designer|Service Designer|Design System Designer|Game Designer|3D Artist|Illustrator|Animator|Art Director|Creative Director|Design Manager|Head of Design|Interior Designer|Fashion Designer|Technical Artist`,
  "Projects and operations": `Project Manager|Program Manager|Technical Program Manager|Scrum Master|Agile Coach|Project Coordinator|Delivery Manager|PMO Analyst|Business Analyst|Business Systems Analyst|Systems Analyst|Functional Consultant|Management Consultant|Strategy Consultant|Strategy Analyst|Operations Manager|Operations Analyst|Operations Associate|Business Operations Manager|Chief of Staff|Chief Operating Officer|Chief Executive Officer|General Manager|Process Improvement Manager|Change Manager|Implementation Manager|Implementation Consultant|SAP Consultant|ERP Consultant|Salesforce Administrator|CRM Administrator`,
  Marketing: `Marketing Manager|Digital Marketing Manager|Product Marketing Manager|Growth Marketing Manager|Performance Marketing Manager|Content Marketing Manager|Marketing Specialist|Marketing Coordinator|Marketing Executive|SEO Specialist|SEO Manager|PPC Specialist|Paid Media Manager|Social Media Manager|Community Manager|Email Marketing Manager|Marketing Operations Manager|Brand Manager|Content Strategist|Content Writer|Copywriter|Technical Writer|Editor|Public Relations Manager|Communications Manager|Event Manager|Event Coordinator|Media Planner|Media Buyer|Market Research Analyst|Influencer Marketing Manager|Partnerships Manager|Head of Marketing|Chief Marketing Officer`,
  "Sales and customers": `Account Executive|Enterprise Account Executive|Account Manager|Key Account Manager|Sales Manager|Sales Representative|Sales Development Representative|Business Development Representative|Business Development Manager|Inside Sales Representative|Field Sales Representative|Sales Engineer|Solutions Engineer|Solutions Consultant|Presales Consultant|Sales Operations Manager|Sales Operations Analyst|Revenue Operations Manager|Regional Sales Manager|Territory Manager|Channel Manager|Partner Manager|Sales Director|Head of Sales|Chief Revenue Officer|Customer Success Manager|Customer Support Representative|Customer Support Specialist|Customer Service Representative|Customer Experience Manager|Technical Account Manager|Call Center Agent|Support Engineer|Real Estate Agent|Insurance Agent|Retail Sales Associate|Sales Associate|Telecaller`,
  "Finance and accounting": `Accountant|Financial Analyst|Finance Manager|Accounting Manager|Financial Controller|Auditor|Internal Auditor|External Auditor|Tax Accountant|Tax Consultant|Tax Manager|Bookkeeper|Accounts Payable Specialist|Accounts Receivable Specialist|Payroll Specialist|Credit Analyst|Risk Analyst|Risk Manager|Investment Analyst|Investment Banking Analyst|Equity Research Analyst|Portfolio Manager|Fund Accountant|Private Equity Associate|Venture Capital Analyst|Trader|Actuary|Underwriter|Loan Officer|Relationship Manager|Wealth Manager|Financial Advisor|Treasury Analyst|FP&A Analyst|FP&A Manager|Cost Accountant|Compliance Analyst|Compliance Officer|AML Analyst|KYC Analyst|Fraud Analyst|Claims Adjuster|Bank Teller|Branch Manager|Chartered Accountant|Chief Financial Officer|Procurement Manager|Procurement Specialist|Buyer`,
  "People and administration": `HR Manager|HR Business Partner|HR Generalist|HR Executive|HR Coordinator|Recruiter|Technical Recruiter|Talent Acquisition Specialist|Talent Acquisition Manager|Sourcer|People Operations Manager|Compensation and Benefits Analyst|Learning and Development Manager|Training Specialist|Employee Relations Manager|HR Director|Chief People Officer|Administrative Assistant|Executive Assistant|Personal Assistant|Office Manager|Office Administrator|Receptionist|Data Entry Clerk|Virtual Assistant|Secretary|Facilities Manager|Translator|Interpreter|Localization Specialist`,
  Legal: `Lawyer|Legal Counsel|Corporate Counsel|General Counsel|Attorney|Solicitor|Paralegal|Legal Assistant|Contract Manager|Contracts Specialist|Privacy Counsel|Patent Attorney|Patent Analyst|Company Secretary|Legal Operations Manager|Policy Analyst|Public Policy Manager`,
  Healthcare: `Registered Nurse|Nurse Practitioner|Staff Nurse|Licensed Practical Nurse|Nursing Assistant|Nurse Manager|Midwife|Physician|General Practitioner|Medical Officer|Resident Doctor|Surgeon|Anesthesiologist|Pediatrician|Psychiatrist|Radiologist|Cardiologist|Dentist|Dental Hygienist|Dental Assistant|Pharmacist|Pharmacy Technician|Physical Therapist|Physiotherapist|Occupational Therapist|Speech Language Pathologist|Respiratory Therapist|Radiographer|Radiologic Technologist|Sonographer|Medical Laboratory Technician|Medical Assistant|Phlebotomist|Paramedic|Emergency Medical Technician|Optometrist|Dietitian|Nutritionist|Psychologist|Clinical Psychologist|Mental Health Counselor|Therapist|Social Worker|Care Assistant|Home Health Aide|Caregiver|Support Worker|Healthcare Administrator|Medical Coder|Medical Billing Specialist|Medical Writer|Veterinarian|Veterinary Technician`,
  "Science and research": `Clinical Research Associate|Clinical Research Coordinator|Clinical Trial Manager|Clinical Data Manager|Regulatory Affairs Specialist|Regulatory Affairs Manager|Pharmacovigilance Specialist|Drug Safety Associate|Medical Science Liaison|Biostatistician|Biologist|Microbiologist|Molecular Biologist|Biochemist|Chemist|Analytical Chemist|Laboratory Technician|Laboratory Manager|Research Associate|Research Assistant|Postdoctoral Researcher|Physicist|Materials Scientist|Environmental Scientist|Geologist|Epidemiologist|Economist|Quality Control Analyst|Validation Engineer|Biomedical Engineer`,
  Engineering: `Mechanical Engineer|Electrical Engineer|Electronics Engineer|Civil Engineer|Structural Engineer|Chemical Engineer|Process Engineer|Manufacturing Engineer|Industrial Engineer|Quality Engineer|Design Engineer|Hardware Engineer|ASIC Design Engineer|FPGA Engineer|Design Verification Engineer|Physical Design Engineer|RF Engineer|Analog Design Engineer|PCB Design Engineer|Controls Engineer|Automation Engineer|PLC Programmer|Robotics Engineer|Mechatronics Engineer|Aerospace Engineer|Automotive Engineer|Materials Engineer|Petroleum Engineer|Mining Engineer|Nuclear Engineer|Power Systems Engineer|Energy Engineer|Renewable Energy Engineer|Solar Engineer|Environmental Engineer|Geotechnical Engineer|Transportation Engineer|Water Resources Engineer|HVAC Engineer|Piping Engineer|Marine Engineer|Maintenance Engineer|Reliability Engineer|Safety Engineer|Field Service Engineer|Project Engineer|Site Engineer|Applications Engineer|Test and Validation Engineer|CAD Designer|Drafter|BIM Modeler|Sustainability Manager`,
  "Construction and property": `Architect|Landscape Architect|Urban Planner|Quantity Surveyor|Land Surveyor|Construction Manager|Construction Superintendent|Site Supervisor|Estimator|Building Inspector|Property Manager|Electrician|Plumber|Carpenter|Welder|Mason|Painter|HVAC Technician|Heavy Equipment Operator|Construction Worker`,
  "Supply chain and manufacturing": `Supply Chain Manager|Supply Chain Analyst|Logistics Manager|Logistics Coordinator|Warehouse Manager|Warehouse Associate|Inventory Manager|Inventory Analyst|Demand Planner|Production Planner|Production Manager|Production Supervisor|Plant Manager|Purchasing Manager|Import Export Specialist|Freight Forwarder|Fleet Manager|Delivery Driver|Truck Driver|Forklift Operator|Machine Operator|CNC Machinist|Assembly Technician|Maintenance Technician|Quality Inspector|EHS Manager|Continuous Improvement Manager`,
  Education: `Teacher|Primary School Teacher|Secondary School Teacher|High School Teacher|Preschool Teacher|Special Education Teacher|Mathematics Teacher|Science Teacher|English Teacher|ESL Teacher|Physics Teacher|Computer Science Teacher|Teaching Assistant|Tutor|Lecturer|Assistant Professor|Associate Professor|Professor|Academic Advisor|School Counselor|Principal|Instructional Designer|Curriculum Developer|Education Coordinator|Librarian|Corporate Trainer`,
  "Hospitality and travel": `Hotel Manager|Front Desk Agent|Guest Relations Officer|Concierge|Restaurant Manager|Chef|Sous Chef|Line Cook|Pastry Chef|Baker|Barista|Bartender|Waiter|Food Service Worker|Housekeeper|Travel Agent|Travel Consultant|Tour Guide|Flight Attendant|Cabin Crew|Pilot|Aircraft Maintenance Engineer|Airport Ground Staff|Ship Captain`,
  "Media and arts": `Journalist|Reporter|News Editor|Video Editor|Videographer|Photographer|Producer|Film Director|Sound Engineer|Audio Engineer|Broadcast Engineer|Podcast Producer|Actor|Musician|Content Creator|Video Producer`,
  "Retail, service and public": `Store Manager|Retail Manager|Assistant Store Manager|Cashier|Merchandiser|Visual Merchandiser|Security Guard|Cleaner|Janitor|Gardener|Hairdresser|Beautician|Fitness Trainer|Personal Trainer|Sports Coach|Police Officer|Firefighter|Civil Servant|Nonprofit Program Manager|Grant Writer|Fundraising Manager|Volunteer Coordinator|Farm Manager|Agronomist|Automotive Technician|Mechanic|Driver`,
} as const;

/** Short forms and other names people type, for the titles that have them. */
const SHORT_FORMS: Readonly<Record<string, string>> = {
  "Software Engineer": "SWE|SDE|Software Development Engineer|Programmer|Coder",
  "Software Developer": "Programmer|SDE",
  "Frontend Engineer": "Front End Engineer|FE Engineer",
  "Frontend Developer": "Front End Developer",
  "Backend Engineer": "Back End Engineer|BE Engineer",
  "Backend Developer": "Back End Developer",
  "Full Stack Engineer": "Fullstack Engineer",
  "Full Stack Developer": "Fullstack Developer|MERN|MEAN",
  "Go Developer": "Golang Developer",
  "Node.js Developer": "NodeJS|Node JS",
  "React Developer": "ReactJS",
  ".NET Developer": "Dot Net|ASP.NET",
  "Chief Technology Officer": "CTO",
  "VP of Engineering": "Vice President of Engineering",
  "Software Development Engineer in Test": "SDET",
  "QA Engineer": "Quality Assurance Engineer|Tester|Software Tester",
  "Site Reliability Engineer": "SRE",
  "Database Administrator": "DBA",
  "Systems Administrator": "Sysadmin|System Administrator",
  "Data Center Technician": "Datacenter",
  "Cybersecurity Analyst": "Cyber Security Analyst|Infosec",
  "Penetration Tester": "Pentester|Ethical Hacker",
  "Identity and Access Management Engineer": "IAM Engineer",
  "Chief Information Security Officer": "CISO",
  "Machine Learning Engineer": "ML Engineer",
  "AI Engineer": "Artificial Intelligence Engineer|GenAI Engineer|LLM Engineer",
  "Business Intelligence Analyst": "BI Analyst",
  "Business Intelligence Developer": "BI Developer|Power BI Developer|Tableau Developer",
  "NLP Engineer": "Natural Language Processing Engineer",
  "Quantitative Analyst": "Quant",
  "Product Manager": "PM",
  "Technical Product Manager": "TPM",
  "Chief Product Officer": "CPO",
  "Associate Product Manager": "APM",
  "UX Designer": "User Experience Designer|UI/UX Designer",
  "UI Designer": "User Interface Designer|UX/UI Designer",
  "Technical Program Manager": "TPM",
  "Program Manager": "Programme Manager",
  "Chief Operating Officer": "COO",
  "Chief Executive Officer": "CEO|Managing Director",
  "SEO Specialist": "Search Engine Optimization",
  "PPC Specialist": "Google Ads|SEM",
  "Public Relations Manager": "PR Manager",
  "Chief Marketing Officer": "CMO",
  "Account Executive": "AE",
  "Sales Development Representative": "SDR",
  "Business Development Representative": "BDR",
  "Business Development Manager": "BDM|BDE|Business Development Executive",
  "Customer Success Manager": "CSM",
  "Technical Account Manager": "TAM",
  "Chief Revenue Officer": "CRO",
  "Real Estate Agent": "Realtor|Estate Agent",
  "Chief Financial Officer": "CFO",
  "Chartered Accountant": "CA|CPA|Certified Public Accountant",
  "FP&A Analyst": "Financial Planning and Analysis",
  "HR Manager": "Human Resources Manager",
  "HR Business Partner": "HRBP|Human Resources Business Partner",
  "HR Generalist": "Human Resources Generalist",
  "Talent Acquisition Specialist": "Recruiter",
  "Virtual Assistant": "VA",
  "Executive Assistant": "EA",
  Lawyer: "Advocate|Barrister",
  "Registered Nurse": "RN",
  "Nurse Practitioner": "NP",
  "Licensed Practical Nurse": "LPN|LVN",
  "Nursing Assistant": "CNA",
  Physician: "Doctor|MD",
  "General Practitioner": "GP|Family Doctor",
  "Emergency Medical Technician": "EMT",
  "Clinical Research Associate": "CRA",
  "Clinical Research Coordinator": "CRC",
  "Postdoctoral Researcher": "Postdoc",
  "Controls Engineer": "Control Systems Engineer",
  "ASIC Design Engineer": "VLSI|RTL Design Engineer|Chip Design",
  "Truck Driver": "Lorry Driver|HGV Driver|CDL",
  "ESL Teacher": "TEFL|TESOL",
  "Flight Attendant": "Air Hostess|Steward",
  Waiter: "Waitress|Server",
  "EHS Manager": "HSE Manager|Health and Safety Manager",
};

/** The titles most people look for, each with its field. */
export const COMMON_TITLES: readonly Option[] = Object.entries(TITLES_BY_FIELD).flatMap(
  ([field, list]) => list.split("|").map((value) => ({ value, detail: field, ...also(value) })),
);

/** Short forms and other spellings people type. */
function also(title: string): { also?: string } {
  const other = SHORT_FORMS[title];
  return other ? { also: other } : {};
}

const LEVELS_TO_AVOID = `Intern|Internship|Trainee|Apprentice|Graduate|Entry Level|Junior|Associate|Mid Level|Senior|Lead|Staff|Principal|Distinguished|Fellow|Architect|Supervisor|Manager|Senior Manager|Head of|Director|Vice President|VP|Chief|CTO|CEO|Founding`;
const KINDS_TO_AVOID = `Sales|Pre-Sales|Business Development|Marketing|Customer Support|Customer Success|Customer Service|Support|Recruiter|Human Resources|Finance|Accounting|Legal|Operations|Administrative|Consultant|Teacher|Trainer|Research|QA|Testing|Test|Security|Hardware|Embedded|Firmware|Frontend|Backend|Full Stack|Mobile|DevOps|Data Entry|Call Center|Field Service|Retail|Warehouse|Driver|Nurse`;
const CONTRACTS_TO_AVOID = `Contract|Contractor|Freelance|Part Time|Temporary|Seasonal|Night Shift|Volunteer|Unpaid|Commission|Working Student|PhD|Postdoc|Clearance`;

/** Words that rule a job out by its title. */
export const TO_AVOID: readonly Option[] = [
  ...LEVELS_TO_AVOID.split("|").map((value) => ({ value, detail: "Seniority" })),
  ...KINDS_TO_AVOID.split("|").map((value) => ({ value, detail: "Kind of work" })),
  ...CONTRACTS_TO_AVOID.split("|").map((value) => ({ value, detail: "Contract" })),
];
