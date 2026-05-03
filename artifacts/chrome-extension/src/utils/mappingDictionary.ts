import type { TabId } from "../lib/vault";

export type VaultPath =
  | `jobs.${string}`
  | `rentals.${string}`
  | `startups.${string}`
  | `freelance.${string}`;

export type FieldDataType =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "currency"
  | "percent"
  | "date"
  | "boolean"
  | "select"
  | "longtext";

export interface FieldMapping {
  key: string;
  label: string;
  description: string;
  vaultPaths: VaultPath[];
  attributes: string[];
  patterns: RegExp[];
  inputTypes?: string[];
  autocomplete?: string[];
  dataType: FieldDataType;
  categories?: TabId[];
  priority?: number;
  transform?: "first_name" | "last_name" | "annual_to_monthly";
}

export const MAPPING_DICTIONARY: Record<string, FieldMapping> = {
  full_name: {
    key: "full_name",
    label: "Full name",
    description: "First + last name on a single line.",
    vaultPaths: ["jobs.fullName", "rentals.fullName", "freelance.fullName"],
    attributes: [
      "name",
      "full_name",
      "fullname",
      "full-name",
      "your_name",
      "your-name",
      "applicant_name",
      "applicant-name",
      "candidate_name",
      "legal_name",
      "legal-name",
      "contact_name",
    ],
    patterns: [
      /\b(full[\s_-]?name|legal[\s_-]?name|your[\s_-]?name|applicant[\s_-]?name|candidate[\s_-]?name|contact[\s_-]?name)\b/i,
      /^name$/i,
    ],
    inputTypes: ["text"],
    autocomplete: ["name"],
    dataType: "text",
    priority: 50,
  },

  first_name: {
    key: "first_name",
    label: "First name",
    description: "Given / first name only.",
    vaultPaths: ["jobs.fullName", "rentals.fullName", "freelance.fullName"],
    attributes: [
      "first_name",
      "firstname",
      "first-name",
      "fname",
      "given_name",
      "given-name",
      "givenname",
    ],
    patterns: [
      /\b(first[\s_-]?name|given[\s_-]?name|forename|fname)\b/i,
    ],
    inputTypes: ["text"],
    autocomplete: ["given-name"],
    dataType: "text",
    priority: 60,
    transform: "first_name",
  },

  last_name: {
    key: "last_name",
    label: "Last name",
    description: "Family / surname only.",
    vaultPaths: ["jobs.fullName", "rentals.fullName", "freelance.fullName"],
    attributes: [
      "last_name",
      "lastname",
      "last-name",
      "lname",
      "surname",
      "family_name",
      "family-name",
      "familyname",
    ],
    patterns: [
      /\b(last[\s_-]?name|family[\s_-]?name|surname|lname)\b/i,
    ],
    inputTypes: ["text"],
    autocomplete: ["family-name"],
    dataType: "text",
    priority: 60,
    transform: "last_name",
  },

  email: {
    key: "email",
    label: "Email address",
    description: "Primary contact email.",
    vaultPaths: [
      "jobs.email",
      "rentals.email",
      "startups.email",
      "freelance.email",
    ],
    attributes: [
      "email",
      "e-mail",
      "e_mail",
      "email_address",
      "email-address",
      "user_email",
      "contact_email",
      "work_email",
    ],
    patterns: [
      /\b(e[\s_-]?mail|email[\s_-]?address)\b/i,
      /^email$/i,
    ],
    inputTypes: ["email", "text"],
    autocomplete: ["email"],
    dataType: "email",
    priority: 70,
  },

  phone: {
    key: "phone",
    label: "Phone number",
    description: "Mobile / contact phone.",
    vaultPaths: ["rentals.phone"],
    attributes: [
      "phone",
      "phone_number",
      "phonenumber",
      "phone-number",
      "mobile",
      "mobile_number",
      "cell",
      "cell_phone",
      "telephone",
      "tel",
      "contact_number",
    ],
    patterns: [
      /\b(phone|mobile|cell)[\s_-]?(number|num|#)?\b/i,
      /\btel(ephone)?\b/i,
    ],
    inputTypes: ["tel", "text"],
    autocomplete: ["tel"],
    dataType: "tel",
    priority: 60,
  },

  resume_url: {
    key: "resume_url",
    label: "Resume / CV link",
    description: "Hosted URL for the candidate's resume.",
    vaultPaths: ["jobs.resumeLink"],
    attributes: [
      "resume",
      "resume_url",
      "resume_link",
      "resume-link",
      "cv",
      "cv_url",
      "cv_link",
      "curriculum_vitae",
    ],
    patterns: [
      /\b(resume|cv|curriculum[\s_-]?vitae)[\s_-]?(url|link|location)?\b/i,
      /\blink[\s_-]?to[\s_-]?(resume|cv)\b/i,
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    dataType: "url",
    categories: ["jobs"],
    priority: 60,
  },

  linkedin_url: {
    key: "linkedin_url",
    label: "LinkedIn URL",
    description: "LinkedIn profile URL.",
    vaultPaths: ["jobs.linkedinUrl"],
    attributes: [
      "linkedin",
      "linkedin_url",
      "linkedin-url",
      "linkedinurl",
      "linked_in",
      "li_profile",
    ],
    patterns: [/linked[\s_-]?in/i],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    dataType: "url",
    priority: 70,
  },

  portfolio_url: {
    key: "portfolio_url",
    label: "Portfolio / personal site",
    description: "Personal website or portfolio URL.",
    vaultPaths: ["jobs.portfolioUrl", "freelance.portfolioUrl"],
    attributes: [
      "portfolio",
      "portfolio_url",
      "portfolio-link",
      "personal_website",
      "personal_site",
      "personal_url",
      "website",
      "personal-page",
    ],
    patterns: [
      /\bportfolio\b/i,
      /\bpersonal[\s_-]?(site|website|page|url)\b/i,
      /\bweb[\s_-]?site\b/i,
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    dataType: "url",
    priority: 50,
  },

  target_salary: {
    key: "target_salary",
    label: "Target / expected salary",
    description: "Annual compensation expectation.",
    vaultPaths: ["jobs.targetSalary"],
    attributes: [
      "target_salary",
      "expected_salary",
      "desired_salary",
      "preferred_salary",
      "salary_expectation",
      "salary_expectations",
      "salary_requirement",
      "salary_range",
      "expected_compensation",
      "comp_expectation",
      "desired_compensation",
    ],
    patterns: [
      /\b(target|expected|desired|preferred|requested)[\s_-]?(salary|compensation|comp|pay)\b/i,
      /\bsalary[\s_-]?(expectation|requirement|range)\b/i,
      /\b(annual|yearly)[\s_-]?(salary|compensation|comp)\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "currency",
    categories: ["jobs"],
    priority: 60,
  },

  years_experience: {
    key: "years_experience",
    label: "Years of experience",
    description: "Total professional experience in years.",
    vaultPaths: ["jobs.yearsExperience", "freelance.yearsExperience"],
    attributes: [
      "years_experience",
      "years_of_experience",
      "yoe",
      "experience_years",
      "total_experience",
      "work_experience_years",
    ],
    patterns: [
      /\byears?[\s_-]?(of[\s_-]?)?experience\b/i,
      /\byoe\b/i,
      /\bhow[\s_-]?many[\s_-]?years\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "number",
    priority: 50,
  },

  preferred_locations: {
    key: "preferred_locations",
    label: "Preferred work locations",
    description: "Preferred cities / regions for work.",
    vaultPaths: ["jobs.preferredLocations"],
    attributes: [
      "preferred_location",
      "preferred_locations",
      "desired_location",
      "work_location",
      "location_preference",
    ],
    patterns: [
      /\b(preferred|desired)[\s_-]?location/i,
      /\blocation[\s_-]?preference/i,
      /\bwhere[\s_-]?(do[\s_-]?you[\s_-]?)?want[\s_-]?to[\s_-]?work\b/i,
    ],
    inputTypes: ["text"],
    dataType: "text",
    categories: ["jobs"],
    priority: 40,
  },

  skills: {
    key: "skills",
    label: "Skills / technologies",
    description: "Comma-separated professional skills.",
    vaultPaths: ["jobs.skills"],
    attributes: [
      "skills",
      "top_skills",
      "key_skills",
      "technologies",
      "tech_stack",
      "expertise",
      "core_competencies",
    ],
    patterns: [
      /\b(top[\s_-]?|key[\s_-]?|core[\s_-]?)?skills?\b/i,
      /\btechnologies\b/i,
      /\btech[\s_-]?stack\b/i,
      /\bexpertise\b/i,
      /\bcompetenc(y|ies)\b/i,
    ],
    inputTypes: ["text"],
    dataType: "text",
    categories: ["jobs"],
    priority: 40,
  },

  work_authorization: {
    key: "work_authorization",
    label: "Work authorization",
    description: "Citizenship / visa / sponsorship status.",
    vaultPaths: ["jobs.workAuthorization"],
    attributes: [
      "work_authorization",
      "work-authorization",
      "work_auth",
      "authorization",
      "visa_status",
      "visa",
      "sponsorship",
      "require_sponsorship",
      "needs_sponsorship",
      "right_to_work",
    ],
    patterns: [
      /\bwork[\s_-]?authoriz/i,
      /\bauthoriz.*(work|employment)/i,
      /\bvisa[\s_-]?(status|sponsor)/i,
      /\bsponsorship\b/i,
      /\bright[\s_-]?to[\s_-]?work\b/i,
      /\b(us|usa|u\.s\.)[\s_-]?citizen/i,
    ],
    inputTypes: ["text", "select-one"],
    dataType: "select",
    categories: ["jobs"],
    priority: 50,
  },

  annual_income: {
    key: "annual_income",
    label: "Annual income",
    description: "Yearly gross income for renter screening.",
    vaultPaths: ["rentals.annualIncome"],
    attributes: [
      "annual_income",
      "yearly_income",
      "gross_income",
      "household_income",
      "income",
      "total_income",
    ],
    patterns: [
      /\b(annual|yearly|gross)[\s_-]?income\b/i,
      /\bhousehold[\s_-]?income\b/i,
      /^income$/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "currency",
    categories: ["rentals"],
    priority: 60,
  },

  monthly_income: {
    key: "monthly_income",
    label: "Monthly income",
    description: "Gross monthly income (derived from annual income / 12).",
    vaultPaths: ["rentals.annualIncome"],
    attributes: [
      "monthly_income",
      "gross_monthly_income",
      "income_monthly",
      "month_income",
    ],
    patterns: [
      /\bmonthly[\s_-]?income\b/i,
      /\bincome[\s_-]?per[\s_-]?month\b/i,
      /\bgross[\s_-]?monthly\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "currency",
    categories: ["rentals"],
    priority: 50,
    transform: "annual_to_monthly",
  },

  credit_score: {
    key: "credit_score",
    label: "Credit score",
    description: "FICO / equivalent credit score.",
    vaultPaths: ["rentals.creditScore"],
    attributes: [
      "credit_score",
      "creditscore",
      "credit-score",
      "fico",
      "fico_score",
      "credit_rating",
    ],
    patterns: [/\bcredit[\s_-]?(score|rating)\b/i, /\bfico\b/i],
    inputTypes: ["number", "text"],
    dataType: "number",
    categories: ["rentals"],
    priority: 70,
  },

  employment_status: {
    key: "employment_status",
    label: "Employment status",
    description: "Full-time, part-time, self-employed, etc.",
    vaultPaths: ["rentals.employmentStatus"],
    attributes: [
      "employment_status",
      "employment_type",
      "employmentstatus",
      "employment",
      "job_status",
      "work_status",
    ],
    patterns: [
      /\bemployment[\s_-]?(status|type)\b/i,
      /\bcurrently[\s_-]?employed\b/i,
      /\bjob[\s_-]?status\b/i,
      /\bemployment$/i,
    ],
    inputTypes: ["text", "select-one"],
    dataType: "select",
    categories: ["rentals"],
    priority: 50,
  },

  current_employer: {
    key: "current_employer",
    label: "Current employer",
    description: "Name of the renter's current employer.",
    vaultPaths: ["rentals.currentEmployer"],
    attributes: [
      "employer",
      "current_employer",
      "current-employer",
      "employer_name",
      "company_name",
      "place_of_employment",
      "workplace",
    ],
    patterns: [
      /\b(current|present)[\s_-]?employer\b/i,
      /\bemployer[\s_-]?(name)?\b/i,
      /\bplace[\s_-]?of[\s_-]?employment\b/i,
      /\bwhere[\s_-]?(do[\s_-]?you[\s_-]?)?work\b/i,
    ],
    inputTypes: ["text"],
    autocomplete: ["organization"],
    dataType: "text",
    categories: ["rentals"],
    priority: 50,
  },

  move_in_date: {
    key: "move_in_date",
    label: "Move-in date",
    description: "Desired move-in / occupancy date.",
    vaultPaths: ["rentals.moveInDate"],
    attributes: [
      "move_in_date",
      "movein_date",
      "movein",
      "move-in",
      "move_in",
      "desired_movein",
      "occupancy_date",
      "start_date",
      "lease_start",
    ],
    patterns: [
      /\bmove[\s_-]?in[\s_-]?date\b/i,
      /\bdesired[\s_-]?move[\s_-]?in\b/i,
      /\boccupancy[\s_-]?date\b/i,
      /\b(lease|tenancy)[\s_-]?start\b/i,
      /\bstart[\s_-]?date\b/i,
    ],
    inputTypes: ["date", "text"],
    dataType: "date",
    categories: ["rentals"],
    priority: 50,
  },

  preferred_city: {
    key: "preferred_city",
    label: "Preferred city / neighborhood",
    description: "Target city or neighborhood for the rental.",
    vaultPaths: ["rentals.preferredCity"],
    attributes: [
      "preferred_city",
      "desired_city",
      "city",
      "city_preference",
      "neighborhood",
      "preferred_neighborhood",
    ],
    patterns: [
      /\b(preferred|desired)[\s_-]?city\b/i,
      /\bneighborhood\b/i,
      /^city$/i,
    ],
    inputTypes: ["text"],
    autocomplete: ["address-level2"],
    dataType: "text",
    categories: ["rentals"],
    priority: 30,
  },

  has_pets: {
    key: "has_pets",
    label: "Has pets",
    description: "Whether the applicant has pets (yes/no).",
    vaultPaths: ["rentals.hasPets"],
    attributes: [
      "has_pets",
      "haspets",
      "pets",
      "any_pets",
      "do_you_have_pets",
    ],
    patterns: [
      /\bhas[\s_-]?pets\b/i,
      /\bany[\s_-]?pets\b/i,
      /\bdo[\s_-]?you[\s_-]?have[\s_-]?pets\b/i,
      /\bpets\?$/i,
    ],
    inputTypes: ["checkbox", "radio", "select-one", "text"],
    dataType: "boolean",
    categories: ["rentals"],
    priority: 60,
  },

  pet_details: {
    key: "pet_details",
    label: "Pet details",
    description: "Free-text description of pets (breed, weight, count).",
    vaultPaths: ["rentals.petDetails"],
    attributes: [
      "pet_details",
      "pet_description",
      "describe_pets",
      "pet_info",
    ],
    patterns: [
      /\bpet[\s_-]?(details|description|info|information)\b/i,
      /\bdescribe[\s_-]?your[\s_-]?pets\b/i,
      /\babout[\s_-]?your[\s_-]?pets\b/i,
    ],
    inputTypes: ["text", "textarea"],
    dataType: "longtext",
    categories: ["rentals"],
    priority: 30,
  },

  founder_name: {
    key: "founder_name",
    label: "Founder name",
    description: "Name of the primary founder / CEO.",
    vaultPaths: ["startups.founderName"],
    attributes: [
      "founder",
      "founder_name",
      "founders",
      "ceo_name",
      "ceo",
      "primary_contact",
    ],
    patterns: [
      /\bfounder[\s_-]?(name|full[\s_-]?name)?\b/i,
      /\bceo[\s_-]?name\b/i,
      /\bprimary[\s_-]?contact\b/i,
    ],
    inputTypes: ["text"],
    dataType: "text",
    categories: ["startups"],
    priority: 50,
  },

  company_name: {
    key: "company_name",
    label: "Company name",
    description: "Name of the company / startup.",
    vaultPaths: ["startups.companyName"],
    attributes: [
      "company",
      "company_name",
      "companyname",
      "startup_name",
      "business_name",
      "organization",
      "organization_name",
      "org_name",
    ],
    patterns: [
      /\b(company|startup|business|organization|org)[\s_-]?name\b/i,
      /^company$/i,
    ],
    inputTypes: ["text"],
    autocomplete: ["organization"],
    dataType: "text",
    categories: ["startups"],
    priority: 60,
  },

  one_liner: {
    key: "one_liner",
    label: "One-liner / elevator pitch",
    description: "Short company description used in pitch forms.",
    vaultPaths: ["startups.oneLiner"],
    attributes: [
      "one_liner",
      "oneliner",
      "tagline",
      "short_description",
      "brief_description",
      "elevator_pitch",
      "pitch",
      "company_description",
    ],
    patterns: [
      /\bone[\s_-]?liner\b/i,
      /\b(short|brief)[\s_-]?description\b/i,
      /\belevator[\s_-]?pitch\b/i,
      /\btagline\b/i,
      /\bwhat[\s_-]?(do[\s_-]?you[\s_-]?do|does[\s_-]?your[\s_-]?company[\s_-]?do)\b/i,
      /\bdescribe[\s_-]?your[\s_-]?(company|startup|business)\b/i,
    ],
    inputTypes: ["text", "textarea"],
    dataType: "longtext",
    categories: ["startups"],
    priority: 50,
  },

  industry: {
    key: "industry",
    label: "Industry / vertical",
    description: "Industry, sector, or market category.",
    vaultPaths: ["startups.industry"],
    attributes: [
      "industry",
      "sector",
      "vertical",
      "market_segment",
      "industry_category",
    ],
    patterns: [
      /\b(industry|sector|vertical|market[\s_-]?segment)\b/i,
      /\bindustry[\s_-]?category\b/i,
    ],
    inputTypes: ["text", "select-one"],
    dataType: "select",
    categories: ["startups"],
    priority: 40,
  },

  funding_stage: {
    key: "funding_stage",
    label: "Funding stage",
    description: "Pre-seed, seed, Series A, etc.",
    vaultPaths: ["startups.stage"],
    attributes: [
      "stage",
      "funding_stage",
      "company_stage",
      "round",
      "round_stage",
      "investment_stage",
    ],
    patterns: [
      /\b(funding|company|investment|round)[\s_-]?stage\b/i,
      /^stage$/i,
      /\bpre[\s_-]?seed\b/i,
      /\bseries[\s_-]?[a-d]\b/i,
    ],
    inputTypes: ["text", "select-one"],
    dataType: "select",
    categories: ["startups"],
    priority: 50,
  },

  monthly_revenue: {
    key: "monthly_revenue",
    label: "Monthly recurring revenue (MRR)",
    description: "Recurring revenue per month.",
    vaultPaths: ["startups.mrr"],
    attributes: [
      "mrr",
      "monthly_revenue",
      "monthly_recurring_revenue",
      "gross_monthly_revenue",
      "revenue_monthly",
      "monthly_run_rate",
    ],
    patterns: [
      /\bmrr\b/i,
      /\bmonthly[\s_-]?(recurring[\s_-]?)?revenue\b/i,
      /\bgross[\s_-]?monthly(?:[\s_-]?revenue)?\b/i,
      /\brevenue[\s_-]?per[\s_-]?month\b/i,
      /\bmonthly[\s_-]?run[\s_-]?rate\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "currency",
    categories: ["startups"],
    priority: 70,
  },

  annual_revenue: {
    key: "annual_revenue",
    label: "Annual recurring revenue (ARR)",
    description: "Recurring revenue per year.",
    vaultPaths: ["startups.arr"],
    attributes: [
      "arr",
      "annual_revenue",
      "annual_recurring_revenue",
      "yearly_revenue",
      "revenue_annual",
      "run_rate",
    ],
    patterns: [
      /\barr\b/i,
      /\bannual[\s_-]?(recurring[\s_-]?)?revenue\b/i,
      /\byearly[\s_-]?revenue\b/i,
      /\brevenue[\s_-]?per[\s_-]?year\b/i,
      /\b(annual[\s_-]?)?run[\s_-]?rate\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "currency",
    categories: ["startups"],
    priority: 70,
  },

  team_size: {
    key: "team_size",
    label: "Team size",
    description: "Number of full-time employees / team members.",
    vaultPaths: ["startups.teamSize"],
    attributes: [
      "team_size",
      "teamsize",
      "headcount",
      "head_count",
      "employees",
      "number_of_employees",
      "company_size",
      "fte",
    ],
    patterns: [
      /\bteam[\s_-]?size\b/i,
      /\bhead[\s_-]?count\b/i,
      /\bnumber[\s_-]?of[\s_-]?(employees|people)\b/i,
      /\bcompany[\s_-]?size\b/i,
      /\bhow[\s_-]?many[\s_-]?(employees|people|teammates)\b/i,
      /\bftes?\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "number",
    categories: ["startups"],
    priority: 50,
  },

  pitch_deck_url: {
    key: "pitch_deck_url",
    label: "Pitch deck URL",
    description: "Hosted pitch deck (Google Slides, DocSend, etc).",
    vaultPaths: ["startups.pitchDeckUrl"],
    attributes: [
      "pitch_deck",
      "pitchdeck",
      "deck_url",
      "deck_link",
      "pitch_deck_url",
      "deck",
      "slides_url",
    ],
    patterns: [
      /\bpitch[\s_-]?deck\b/i,
      /\bdeck[\s_-]?(url|link)\b/i,
      /\bslide[\s_-]?deck\b/i,
      /^deck$/i,
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    dataType: "url",
    categories: ["startups"],
    priority: 60,
  },

  website_url: {
    key: "website_url",
    label: "Company website",
    description: "Public company website URL.",
    vaultPaths: ["startups.websiteUrl"],
    attributes: [
      "website",
      "website_url",
      "company_website",
      "company_url",
      "homepage",
      "site_url",
    ],
    patterns: [
      /\bcompany[\s_-]?(website|url|site)\b/i,
      /\bhome[\s_-]?page\b/i,
      /^website$/i,
    ],
    inputTypes: ["url", "text"],
    autocomplete: ["url"],
    dataType: "url",
    categories: ["startups"],
    priority: 40,
  },

  primary_service: {
    key: "primary_service",
    label: "Primary service",
    description: "Main service offered by the freelancer.",
    vaultPaths: ["freelance.primaryService"],
    attributes: [
      "primary_service",
      "service",
      "service_offered",
      "specialty",
      "specialization",
      "main_service",
      "offering",
    ],
    patterns: [
      /\bprimary[\s_-]?service\b/i,
      /\bservice[\s_-]?offered\b/i,
      /\bspecial(ty|ization)\b/i,
      /\bmain[\s_-]?service\b/i,
      /\bwhat[\s_-]?do[\s_-]?you[\s_-]?(do|offer)\b/i,
    ],
    inputTypes: ["text", "select-one"],
    dataType: "select",
    categories: ["freelance"],
    priority: 50,
  },

  hourly_rate: {
    key: "hourly_rate",
    label: "Hourly rate",
    description: "Billing rate in USD/hour.",
    vaultPaths: ["freelance.hourlyRate"],
    attributes: [
      "hourly_rate",
      "rate",
      "rate_per_hour",
      "hourly",
      "hourly_pay",
      "hourly_price",
      "per_hour",
    ],
    patterns: [
      /\bhourly[\s_-]?rate\b/i,
      /\brate[\s_-]?per[\s_-]?hour\b/i,
      /\b\$\/hr\b/i,
      /\busd[\s_-]?\/[\s_-]?hour\b/i,
      /^rate$/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "currency",
    categories: ["freelance"],
    priority: 60,
  },

  weekly_availability: {
    key: "weekly_availability",
    label: "Weekly availability",
    description: "Hours available per week.",
    vaultPaths: ["freelance.weeklyAvailability"],
    attributes: [
      "weekly_availability",
      "hours_per_week",
      "weekly_hours",
      "available_hours",
      "hours_available",
    ],
    patterns: [
      /\b(weekly[\s_-]?availability|hours[\s_-]?per[\s_-]?week|weekly[\s_-]?hours)\b/i,
      /\bhours[\s_-]?available\b/i,
    ],
    inputTypes: ["number", "text"],
    dataType: "number",
    categories: ["freelance"],
    priority: 50,
  },

  preferred_projects: {
    key: "preferred_projects",
    label: "Preferred projects",
    description: "Description of preferred project types.",
    vaultPaths: ["freelance.preferredProjects"],
    attributes: [
      "preferred_projects",
      "project_preference",
      "ideal_projects",
      "project_types",
      "desired_projects",
    ],
    patterns: [
      /\b(preferred|ideal|desired)[\s_-]?projects?\b/i,
      /\bproject[\s_-]?(preference|type)\b/i,
      /\bwhat[\s_-]?kind[\s_-]?of[\s_-]?work\b/i,
    ],
    inputTypes: ["text", "textarea"],
    dataType: "longtext",
    categories: ["freelance"],
    priority: 30,
  },

  timezone: {
    key: "timezone",
    label: "Timezone",
    description: "Working timezone (e.g. UTC-5 EST).",
    vaultPaths: ["freelance.timezone"],
    attributes: [
      "timezone",
      "time_zone",
      "tz",
      "working_timezone",
    ],
    patterns: [
      /\btime[\s_-]?zone\b/i,
      /^tz$/i,
      /\butc[\s_-]?offset\b/i,
    ],
    inputTypes: ["text", "select-one"],
    dataType: "select",
    categories: ["freelance"],
    priority: 50,
  },
};

export type MappingKey = keyof typeof MAPPING_DICTIONARY;

const NEGATIVE_NAME_TOKENS = [
  "search",
  "query",
  "captcha",
  "csrf",
  "honeypot",
  "_token",
  "filter",
];

export interface AttributeBag {
  name: string;
  id: string;
  placeholder: string;
  ariaLabel: string;
  autocomplete: string;
  type: string;
  label: string;
}

export function readAttributeBag(el: Element): AttributeBag {
  const get = (k: string) => (el.getAttribute(k) ?? "").toString();
  return {
    name: get("name"),
    id: get("id"),
    placeholder: get("placeholder"),
    ariaLabel: get("aria-label") || get("aria-labelledby"),
    autocomplete: get("autocomplete"),
    type: deriveControlType(el),
    label: "",
  };
}

function deriveControlType(el: Element): string {
  const tag = el.tagName;
  if (tag === "TEXTAREA") return "textarea";
  if (tag === "SELECT") {
    const sel = el as HTMLSelectElement;
    return sel.multiple ? "select-multiple" : "select-one";
  }
  if (tag === "INPUT") {
    const input = el as HTMLInputElement;
    return (input.type || "text").toLowerCase();
  }
  const role = (el.getAttribute("role") || "").toLowerCase();
  if (role === "combobox" || role === "listbox") return "select-one";
  if (role === "textbox") return "text";
  return (el.getAttribute("type") || "text").toLowerCase();
}

function normalizeAttr(value: string): string {
  return value
    .toLowerCase()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[\s\-_./]+/g, " ")
    .trim();
}

function attributeContains(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  const h = normalizeAttr(haystack);
  const n = normalizeAttr(needle);
  if (!n) return false;
  if (h === n) return true;
  return new RegExp(`(^|\\s)${escapeRegex(n)}(\\s|$)`, "i").test(h);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface MatchScore {
  mapping: FieldMapping;
  score: number;
  reasons: string[];
}

export function matchElement(
  el: Element,
  options: { activeCategory?: TabId; labelText?: string } = {},
): MatchScore | null {
  const bag = readAttributeBag(el);
  if (options.labelText) bag.label = options.labelText;

  const haystackParts = [
    bag.name,
    bag.id,
    bag.placeholder,
    bag.ariaLabel,
    bag.autocomplete,
    bag.label,
  ].filter(Boolean);

  if (haystackParts.length === 0) return null;

  const normalizedHaystack = normalizeAttr(haystackParts.join(" "));

  for (const token of NEGATIVE_NAME_TOKENS) {
    if (attributeContains(bag.name, token) || attributeContains(bag.id, token)) {
      return null;
    }
  }

  let best: MatchScore | null = null;

  for (const mapping of Object.values(MAPPING_DICTIONARY)) {
    const reasons: string[] = [];
    let score = 0;

    if (
      mapping.inputTypes &&
      bag.type &&
      !mapping.inputTypes.includes(bag.type)
    ) {
      if (
        !(
          (bag.type === "text" || bag.type === "") &&
          (mapping.inputTypes.includes("text") ||
            mapping.inputTypes.includes("textarea"))
        )
      ) {
        continue;
      }
    }

    if (
      mapping.autocomplete &&
      bag.autocomplete &&
      mapping.autocomplete.includes(bag.autocomplete.toLowerCase())
    ) {
      score += 80;
      reasons.push(`autocomplete=${bag.autocomplete}`);
    }

    for (const attr of mapping.attributes) {
      if (
        attributeContains(bag.name, attr) ||
        attributeContains(bag.id, attr)
      ) {
        score += 50;
        reasons.push(`attr:${attr}`);
        break;
      }
      if (
        attributeContains(bag.placeholder, attr) ||
        attributeContains(bag.ariaLabel, attr) ||
        attributeContains(bag.label, attr)
      ) {
        score += 30;
        reasons.push(`text:${attr}`);
        break;
      }
    }

    for (const pattern of mapping.patterns) {
      if (pattern.test(normalizedHaystack)) {
        score += 40;
        reasons.push(`pattern:${pattern.source.slice(0, 32)}`);
        break;
      }
    }

    if (score === 0) continue;

    if (mapping.categories && options.activeCategory) {
      if (mapping.categories.includes(options.activeCategory)) score += 25;
      else score -= 50;
    }

    if (mapping.priority) score += mapping.priority * 0.2;

    if (!best || score > best.score) {
      best = { mapping, score, reasons };
    }
  }

  if (!best || best.score < 30) return null;
  return best;
}

export function resolveVaultValue(
  mapping: FieldMapping,
  vault: Record<string, Record<string, string>>,
  preferredCategory?: TabId,
): string | null {
  const ordered = [...mapping.vaultPaths].sort((a, b) => {
    if (!preferredCategory) return 0;
    const aPref = a.startsWith(`${preferredCategory}.`) ? -1 : 0;
    const bPref = b.startsWith(`${preferredCategory}.`) ? -1 : 0;
    return aPref - bPref;
  });
  let raw: string | null = null;
  for (const path of ordered) {
    const [tab, field] = path.split(".") as [TabId, string];
    const tabData = vault[tab];
    const value = tabData?.[field];
    if (value && value.trim()) {
      raw = value.trim();
      break;
    }
  }
  if (raw === null) return null;
  return applyTransform(raw, mapping.transform);
}

function applyTransform(
  raw: string,
  transform: FieldMapping["transform"],
): string | null {
  if (!transform) return raw;
  if (transform === "first_name") {
    const parts = raw.split(/\s+/).filter(Boolean);
    return parts[0] ?? null;
  }
  if (transform === "last_name") {
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return null;
    return parts.slice(1).join(" ");
  }
  if (transform === "annual_to_monthly") {
    const numeric = Number(raw.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
    const monthly = Math.round(numeric / 12);
    return String(monthly);
  }
  return raw;
}

export function findMappingByKey(key: string): FieldMapping | undefined {
  return MAPPING_DICTIONARY[key];
}

export function findMappingByText(
  text: string,
  options: { activeCategory?: TabId } = {},
): FieldMapping | null {
  if (!text) return null;
  const normalized = normalizeAttr(text);
  let best: { mapping: FieldMapping; score: number } | null = null;
  for (const mapping of Object.values(MAPPING_DICTIONARY)) {
    let score = 0;
    for (const attr of mapping.attributes) {
      if (attributeContains(normalized, attr)) {
        score += 30;
        break;
      }
    }
    for (const pattern of mapping.patterns) {
      if (pattern.test(normalized)) {
        score += 40;
        break;
      }
    }
    if (mapping.categories && options.activeCategory) {
      if (mapping.categories.includes(options.activeCategory)) score += 25;
      else score -= 50;
    }
    if (score === 0) continue;
    if (!best || score > best.score) best = { mapping, score };
  }
  return best && best.score >= 40 ? best.mapping : null;
}

export const MAPPING_KEYS = Object.keys(MAPPING_DICTIONARY) as MappingKey[];
