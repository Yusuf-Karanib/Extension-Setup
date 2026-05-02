import { useEffect, useRef, useState, type ReactNode } from "react";

type TabId = "jobs" | "rentals" | "startups" | "freelance";

interface JobsData {
  fullName: string;
  email: string;
  resumeLink: string;
  linkedinUrl: string;
  portfolioUrl: string;
  targetSalary: string;
  yearsExperience: string;
  preferredLocations: string;
  skills: string;
  workAuthorization: string;
}

interface RentalsData {
  fullName: string;
  email: string;
  phone: string;
  annualIncome: string;
  creditScore: string;
  employmentStatus: string;
  currentEmployer: string;
  moveInDate: string;
  preferredCity: string;
  hasPets: string;
  petDetails: string;
}

interface StartupsData {
  founderName: string;
  email: string;
  companyName: string;
  oneLiner: string;
  industry: string;
  stage: string;
  mrr: string;
  arr: string;
  teamSize: string;
  pitchDeckUrl: string;
  websiteUrl: string;
}

interface FreelanceData {
  fullName: string;
  email: string;
  primaryService: string;
  hourlyRate: string;
  weeklyAvailability: string;
  yearsExperience: string;
  portfolioUrl: string;
  preferredProjects: string;
  timezone: string;
}

interface VaultData {
  jobs: JobsData;
  rentals: RentalsData;
  startups: StartupsData;
  freelance: FreelanceData;
}

const STORAGE_KEY = "universal_vault_data";

const DEFAULT_DATA: VaultData = {
  jobs: {
    fullName: "",
    email: "",
    resumeLink: "",
    linkedinUrl: "",
    portfolioUrl: "",
    targetSalary: "",
    yearsExperience: "",
    preferredLocations: "",
    skills: "",
    workAuthorization: "",
  },
  rentals: {
    fullName: "",
    email: "",
    phone: "",
    annualIncome: "",
    creditScore: "",
    employmentStatus: "",
    currentEmployer: "",
    moveInDate: "",
    preferredCity: "",
    hasPets: "no",
    petDetails: "",
  },
  startups: {
    founderName: "",
    email: "",
    companyName: "",
    oneLiner: "",
    industry: "",
    stage: "",
    mrr: "",
    arr: "",
    teamSize: "",
    pitchDeckUrl: "",
    websiteUrl: "",
  },
  freelance: {
    fullName: "",
    email: "",
    primaryService: "",
    hourlyRate: "",
    weeklyAvailability: "",
    yearsExperience: "",
    portfolioUrl: "",
    preferredProjects: "",
    timezone: "",
  },
};

const TABS: { id: TabId; label: string; icon: ReactNode }[] = [
  {
    id: "jobs",
    label: "Jobs",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    id: "rentals",
    label: "Rentals",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    id: "startups",
    label: "Startups",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
      </svg>
    ),
  },
  {
    id: "freelance",
    label: "Freelance",
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
      </svg>
    ),
  },
];

function loadFromStorage(): Promise<VaultData> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        resolve(mergeWithDefaults(parsed));
      } catch {
        resolve(DEFAULT_DATA);
      }
      return;
    }
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      resolve(mergeWithDefaults(result[STORAGE_KEY] ?? {}));
    });
  });
}

function saveToStorage(data: VaultData): Promise<void> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // ignore
      }
      resolve();
      return;
    }
    chrome.storage.local.set({ [STORAGE_KEY]: data }, () => resolve());
  });
}

function openDashboard(): void {
  if (typeof chrome !== "undefined" && chrome.tabs?.create && chrome.runtime?.getURL) {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
    return;
  }
  window.open("/dashboard.html", "_blank", "noopener,noreferrer");
}

function mergeWithDefaults(stored: Partial<VaultData>): VaultData {
  return {
    jobs: { ...DEFAULT_DATA.jobs, ...(stored.jobs ?? {}) },
    rentals: { ...DEFAULT_DATA.rentals, ...(stored.rentals ?? {}) },
    startups: { ...DEFAULT_DATA.startups, ...(stored.startups ?? {}) },
    freelance: { ...DEFAULT_DATA.freelance, ...(stored.freelance ?? {}) },
  };
}

export default function Popup() {
  const [activeTab, setActiveTab] = useState<TabId>("jobs");
  const [data, setData] = useState<VaultData>(DEFAULT_DATA);
  const [loaded, setLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    loadFromStorage().then((stored) => {
      setData(stored);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    setSaveStatus("saving");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      await saveToStorage(data);
      setSaveStatus("saved");
      if (statusTimer.current) clearTimeout(statusTimer.current);
      statusTimer.current = setTimeout(() => setSaveStatus("idle"), 1500);
    }, 400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [data, loaded]);

  function updateField<K extends TabId>(
    tab: K,
    field: keyof VaultData[K],
    value: string,
  ) {
    setData((prev) => ({
      ...prev,
      [tab]: { ...prev[tab], [field]: value },
    }));
  }

  return (
    <div className="w-[400px] min-h-[520px] bg-white font-sans text-sm text-gray-800 flex flex-col">
      <header className="bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3 flex items-center gap-2">
        <div className="w-7 h-7 rounded-md bg-white/20 flex items-center justify-center">
          <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <div className="flex-1">
          <h1 className="text-white font-semibold leading-tight tracking-tight">Universal Vault</h1>
          <p className="text-indigo-100 text-[11px] leading-tight">Your details, ready to autofill</p>
        </div>
        <SaveStatusBadge status={saveStatus} />
        <button
          onClick={openDashboard}
          title="Open Application Tracker"
          className="ml-1 inline-flex items-center gap-1 text-[11px] font-medium text-white bg-white/15 hover:bg-white/25 transition-colors rounded-md px-2 py-1"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h10M4 18h16" />
          </svg>
          Tracker
        </button>
      </header>

      <nav className="grid grid-cols-4 border-b border-gray-200 bg-gray-50">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-col items-center justify-center gap-1 py-2.5 text-xs font-medium transition-colors relative ${
                isActive
                  ? "text-indigo-600 bg-white"
                  : "text-gray-500 hover:text-gray-800 hover:bg-gray-100"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {isActive && (
                <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-indigo-600 rounded-t-full" />
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-y-auto p-4 max-h-[440px]">
        {activeTab === "jobs" && (
          <JobsForm data={data.jobs} onChange={(field, value) => updateField("jobs", field, value)} />
        )}
        {activeTab === "rentals" && (
          <RentalsForm data={data.rentals} onChange={(field, value) => updateField("rentals", field, value)} />
        )}
        {activeTab === "startups" && (
          <StartupsForm data={data.startups} onChange={(field, value) => updateField("startups", field, value)} />
        )}
        {activeTab === "freelance" && (
          <FreelanceForm data={data.freelance} onChange={(field, value) => updateField("freelance", field, value)} />
        )}
      </div>

      <footer className="px-4 py-2 border-t border-gray-100 bg-gray-50 text-[11px] text-gray-400 text-center">
        Auto-saved to your browser. Never sent anywhere.
      </footer>
    </div>
  );
}

function SaveStatusBadge({ status }: { status: "idle" | "saving" | "saved" }) {
  if (status === "idle") {
    return <span className="text-indigo-100 text-[11px] font-medium">Vault</span>;
  }
  if (status === "saving") {
    return (
      <span className="flex items-center gap-1 text-indigo-100 text-[11px] font-medium">
        <span className="w-1.5 h-1.5 rounded-full bg-indigo-200 animate-pulse" />
        Saving
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-emerald-200 text-[11px] font-medium">
      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={3}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
      </svg>
      Saved
    </span>
  );
}

interface FieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  prefix?: string;
}

function Field({ label, name, value, onChange, placeholder, type = "text", prefix }: FieldProps) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <div className="relative">
        {prefix && (
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none">
            {prefix}
          </span>
        )}
        <input
          id={name}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full rounded-md border border-gray-200 bg-white py-2 pr-3 text-sm placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-shadow ${
            prefix ? "pl-7" : "pl-3"
          }`}
        />
      </div>
    </div>
  );
}

interface SelectFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

function SelectField({ label, name, value, onChange, options }: SelectFieldProps) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <select
        id={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
      >
        <option value="">Select…</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

interface TextareaFieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}

function TextareaField({ label, name, value, onChange, placeholder, rows = 2 }: TextareaFieldProps) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-medium text-gray-600 mb-1">
        {label}
      </label>
      <textarea
        id={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className="w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-sm placeholder:text-gray-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none"
      />
    </div>
  );
}

function JobsForm({
  data,
  onChange,
}: {
  data: JobsData;
  onChange: <K extends keyof JobsData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Identity</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Full Name" name="jobs-fullName" value={data.fullName} onChange={(v) => onChange("fullName", v)} placeholder="Jane Doe" />
        <Field label="Email" name="jobs-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="jane@example.com" />
      </div>

      <SectionTitle>Application Materials</SectionTitle>
      <Field label="Resume Link" name="jobs-resumeLink" type="url" value={data.resumeLink} onChange={(v) => onChange("resumeLink", v)} placeholder="https://drive.google.com/…" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="LinkedIn URL" name="jobs-linkedinUrl" type="url" value={data.linkedinUrl} onChange={(v) => onChange("linkedinUrl", v)} placeholder="linkedin.com/in/…" />
        <Field label="Portfolio URL" name="jobs-portfolioUrl" type="url" value={data.portfolioUrl} onChange={(v) => onChange("portfolioUrl", v)} placeholder="yourportfolio.com" />
      </div>

      <SectionTitle>Preferences</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Target Salary" name="jobs-targetSalary" prefix="$" value={data.targetSalary} onChange={(v) => onChange("targetSalary", v)} placeholder="120,000" />
        <Field label="Years of Experience" name="jobs-yearsExperience" type="number" value={data.yearsExperience} onChange={(v) => onChange("yearsExperience", v)} placeholder="5" />
      </div>
      <Field label="Preferred Locations" name="jobs-preferredLocations" value={data.preferredLocations} onChange={(v) => onChange("preferredLocations", v)} placeholder="Remote, NYC, SF" />
      <TextareaField label="Top Skills" name="jobs-skills" value={data.skills} onChange={(v) => onChange("skills", v)} placeholder="React, TypeScript, Node.js, PostgreSQL" rows={2} />
      <SelectField
        label="Work Authorization"
        name="jobs-workAuthorization"
        value={data.workAuthorization}
        onChange={(v) => onChange("workAuthorization", v)}
        options={[
          { value: "citizen", label: "Citizen" },
          { value: "permanent_resident", label: "Permanent Resident" },
          { value: "visa_required", label: "Requires Visa Sponsorship" },
          { value: "other", label: "Other" },
        ]}
      />
    </div>
  );
}

function RentalsForm({
  data,
  onChange,
}: {
  data: RentalsData;
  onChange: <K extends keyof RentalsData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Identity</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Full Name" name="rentals-fullName" value={data.fullName} onChange={(v) => onChange("fullName", v)} placeholder="Jane Doe" />
        <Field label="Phone" name="rentals-phone" type="tel" value={data.phone} onChange={(v) => onChange("phone", v)} placeholder="(555) 123-4567" />
      </div>
      <Field label="Email" name="rentals-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="jane@example.com" />

      <SectionTitle>Financial</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Annual Income" name="rentals-annualIncome" prefix="$" value={data.annualIncome} onChange={(v) => onChange("annualIncome", v)} placeholder="85,000" />
        <Field label="Credit Score" name="rentals-creditScore" type="number" value={data.creditScore} onChange={(v) => onChange("creditScore", v)} placeholder="720" />
      </div>

      <SectionTitle>Employment</SectionTitle>
      <SelectField
        label="Employment Status"
        name="rentals-employmentStatus"
        value={data.employmentStatus}
        onChange={(v) => onChange("employmentStatus", v)}
        options={[
          { value: "full_time", label: "Full-time" },
          { value: "part_time", label: "Part-time" },
          { value: "self_employed", label: "Self-employed" },
          { value: "contract", label: "Contract" },
          { value: "student", label: "Student" },
          { value: "retired", label: "Retired" },
        ]}
      />
      <Field label="Current Employer" name="rentals-currentEmployer" value={data.currentEmployer} onChange={(v) => onChange("currentEmployer", v)} placeholder="Acme Corp" />

      <SectionTitle>Move-in Details</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Move-in Date" name="rentals-moveInDate" type="date" value={data.moveInDate} onChange={(v) => onChange("moveInDate", v)} />
        <Field label="Preferred City" name="rentals-preferredCity" value={data.preferredCity} onChange={(v) => onChange("preferredCity", v)} placeholder="Brooklyn, NY" />
      </div>
      <SelectField
        label="Pets?"
        name="rentals-hasPets"
        value={data.hasPets}
        onChange={(v) => onChange("hasPets", v)}
        options={[
          { value: "no", label: "No pets" },
          { value: "yes", label: "Yes" },
        ]}
      />
      {data.hasPets === "yes" && (
        <Field label="Pet Details" name="rentals-petDetails" value={data.petDetails} onChange={(v) => onChange("petDetails", v)} placeholder="1 cat, 12 lbs" />
      )}
    </div>
  );
}

function StartupsForm({
  data,
  onChange,
}: {
  data: StartupsData;
  onChange: <K extends keyof StartupsData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Founder</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Founder Name" name="startups-founderName" value={data.founderName} onChange={(v) => onChange("founderName", v)} placeholder="Alex Founder" />
        <Field label="Email" name="startups-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="alex@startup.com" />
      </div>

      <SectionTitle>Company</SectionTitle>
      <Field label="Company Name" name="startups-companyName" value={data.companyName} onChange={(v) => onChange("companyName", v)} placeholder="Acme AI" />
      <TextareaField label="One-liner" name="startups-oneLiner" value={data.oneLiner} onChange={(v) => onChange("oneLiner", v)} placeholder="We help X do Y by Z." rows={2} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Industry" name="startups-industry" value={data.industry} onChange={(v) => onChange("industry", v)} placeholder="DevTools" />
        <SelectField
          label="Stage"
          name="startups-stage"
          value={data.stage}
          onChange={(v) => onChange("stage", v)}
          options={[
            { value: "pre_seed", label: "Pre-seed" },
            { value: "seed", label: "Seed" },
            { value: "series_a", label: "Series A" },
            { value: "series_b", label: "Series B" },
            { value: "growth", label: "Growth" },
            { value: "bootstrapped", label: "Bootstrapped" },
          ]}
        />
      </div>

      <SectionTitle>Traction</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="MRR" name="startups-mrr" prefix="$" value={data.mrr} onChange={(v) => onChange("mrr", v)} placeholder="12,500" />
        <Field label="ARR" name="startups-arr" prefix="$" value={data.arr} onChange={(v) => onChange("arr", v)} placeholder="150,000" />
      </div>
      <Field label="Team Size" name="startups-teamSize" type="number" value={data.teamSize} onChange={(v) => onChange("teamSize", v)} placeholder="4" />

      <SectionTitle>Links</SectionTitle>
      <Field label="Pitch Deck URL" name="startups-pitchDeckUrl" type="url" value={data.pitchDeckUrl} onChange={(v) => onChange("pitchDeckUrl", v)} placeholder="https://docsend.com/…" />
      <Field label="Website URL" name="startups-websiteUrl" type="url" value={data.websiteUrl} onChange={(v) => onChange("websiteUrl", v)} placeholder="https://acme.ai" />
    </div>
  );
}

function FreelanceForm({
  data,
  onChange,
}: {
  data: FreelanceData;
  onChange: <K extends keyof FreelanceData>(field: K, value: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionTitle>Identity</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Full Name" name="freelance-fullName" value={data.fullName} onChange={(v) => onChange("fullName", v)} placeholder="Jane Doe" />
        <Field label="Email" name="freelance-email" type="email" value={data.email} onChange={(v) => onChange("email", v)} placeholder="jane@example.com" />
      </div>

      <SectionTitle>Service</SectionTitle>
      <Field label="Primary Service" name="freelance-primaryService" value={data.primaryService} onChange={(v) => onChange("primaryService", v)} placeholder="Full-stack web development" />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Hourly Rate" name="freelance-hourlyRate" prefix="$" value={data.hourlyRate} onChange={(v) => onChange("hourlyRate", v)} placeholder="120" />
        <Field label="Hours / Week" name="freelance-weeklyAvailability" type="number" value={data.weeklyAvailability} onChange={(v) => onChange("weeklyAvailability", v)} placeholder="20" />
      </div>
      <Field label="Years of Experience" name="freelance-yearsExperience" type="number" value={data.yearsExperience} onChange={(v) => onChange("yearsExperience", v)} placeholder="6" />

      <SectionTitle>Discovery</SectionTitle>
      <Field label="Portfolio URL" name="freelance-portfolioUrl" type="url" value={data.portfolioUrl} onChange={(v) => onChange("portfolioUrl", v)} placeholder="https://janedoe.dev" />
      <TextareaField label="Preferred Project Types" name="freelance-preferredProjects" value={data.preferredProjects} onChange={(v) => onChange("preferredProjects", v)} placeholder="SaaS MVPs, design systems, marketing sites" rows={2} />
      <Field label="Timezone" name="freelance-timezone" value={data.timezone} onChange={(v) => onChange("timezone", v)} placeholder="UTC-5 (EST)" />
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mt-1 first:mt-0">
      {children}
    </h2>
  );
}
