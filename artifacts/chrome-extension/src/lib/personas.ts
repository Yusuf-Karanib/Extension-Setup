import {
  DEFAULT_DATA,
  STORAGE_KEY,
  mergeWithDefaults,
  type VaultData,
} from "./vault";

/**
 * A Persona is a complete, self-contained Vault that the user can switch
 * between. Example: a freelancer might have one persona for "Web Developer"
 * (with one set of skills, hourly rate, and portfolio) and another for
 * "Graphic Designer" (different skills, rate, links).
 *
 * Storage layout:
 *   - PERSONAS_KEY: PersonaState { personas, activePersonaId }   (canonical)
 *   - STORAGE_KEY (legacy): VaultData of the *active* persona    (mirror)
 *
 * The legacy mirror keeps the content script unchanged — it still reads
 * STORAGE_KEY and always sees only the active persona's data, so autofill
 * never leaks data from other personas onto a page.
 */
export interface Persona {
  id: string;
  name: string;
  data: VaultData;
  createdAt: number;
  updatedAt: number;
}

export interface PersonaState {
  personas: Persona[];
  activePersonaId: string;
}

export const PERSONAS_KEY = "universal_vault_personas";
const DEFAULT_PERSONA_NAME = "Default";
const MAX_NAME_LEN = 60;

export function genPersonaId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function clampName(name: string, fallback: string): string {
  const trimmed = (name || "").trim().slice(0, MAX_NAME_LEN);
  return trimmed || fallback;
}

function makePersona(name: string, data: VaultData): Persona {
  const now = Date.now();
  return {
    id: genPersonaId(),
    name: clampName(name, DEFAULT_PERSONA_NAME),
    data: mergeWithDefaults(data),
    createdAt: now,
    updatedAt: now,
  };
}

/** Defensive parser: accepts unknown blobs from storage and produces a
 *  guaranteed-valid PersonaState. If `raw` is malformed or missing, falls
 *  back to wrapping `legacyVault` (or DEFAULT_DATA) into a single Default
 *  persona — this is how migration from the pre-persona schema happens. */
function sanitizeState(
  raw: unknown,
  legacyVault: VaultData | null,
): PersonaState {
  if (raw && typeof raw === "object") {
    const obj = raw as { personas?: unknown; activePersonaId?: unknown };
    if (Array.isArray(obj.personas) && obj.personas.length > 0) {
      const personas: Persona[] = [];
      for (const p of obj.personas) {
        if (!p || typeof p !== "object") continue;
        const cand = p as Partial<Persona>;
        if (typeof cand.id !== "string" || !cand.id) continue;
        personas.push({
          id: cand.id,
          name: clampName(
            typeof cand.name === "string" ? cand.name : "",
            DEFAULT_PERSONA_NAME,
          ),
          data: mergeWithDefaults((cand.data as VaultData) ?? null),
          createdAt:
            typeof cand.createdAt === "number" ? cand.createdAt : Date.now(),
          updatedAt:
            typeof cand.updatedAt === "number" ? cand.updatedAt : Date.now(),
        });
      }
      if (personas.length > 0) {
        const want =
          typeof obj.activePersonaId === "string" ? obj.activePersonaId : "";
        const activePersonaId = personas.some((p) => p.id === want)
          ? want
          : personas[0].id;
        return { personas, activePersonaId };
      }
    }
  }
  // Bootstrap: wrap legacy single-vault data into a Default persona, or
  // start completely fresh.
  const seed = legacyVault ?? DEFAULT_DATA;
  const persona = makePersona(DEFAULT_PERSONA_NAME, seed);
  return { personas: [persona], activePersonaId: persona.id };
}

export function getActivePersona(state: PersonaState): Persona {
  return (
    state.personas.find((p) => p.id === state.activePersonaId) ??
    state.personas[0]
  );
}

export function loadPersonaState(): Promise<PersonaState> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        const rawState = localStorage.getItem(PERSONAS_KEY);
        const rawLegacy = localStorage.getItem(STORAGE_KEY);
        const stateRaw = rawState ? JSON.parse(rawState) : null;
        const legacy = rawLegacy ? mergeWithDefaults(JSON.parse(rawLegacy)) : null;
        resolve(sanitizeState(stateRaw, legacy));
      } catch {
        resolve(sanitizeState(null, null));
      }
      return;
    }
    chrome.storage.local.get([PERSONAS_KEY, STORAGE_KEY], (result) => {
      const stateRaw = result?.[PERSONAS_KEY] ?? null;
      const legacy =
        result?.[STORAGE_KEY] != null
          ? mergeWithDefaults(result[STORAGE_KEY])
          : null;
      resolve(sanitizeState(stateRaw, legacy));
    });
  });
}

export function savePersonaState(state: PersonaState): Promise<void> {
  // Mirror the active persona's VaultData to the legacy STORAGE_KEY so the
  // content script (which still reads that key) only ever sees the
  // currently-active persona — autofill cannot leak data across personas.
  const active = getActivePersona(state);
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.storage?.local) {
      try {
        localStorage.setItem(PERSONAS_KEY, JSON.stringify(state));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(active.data));
      } catch {
        // ignore
      }
      resolve();
      return;
    }
    chrome.storage.local.set(
      { [PERSONAS_KEY]: state, [STORAGE_KEY]: active.data },
      () => resolve(),
    );
  });
}

export function watchPersonaState(
  handler: (state: PersonaState) => void,
): () => void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) {
    return () => {};
  }
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area !== "local" || !(PERSONAS_KEY in changes)) return;
    handler(sanitizeState(changes[PERSONAS_KEY].newValue ?? null, null));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

// --- Pure mutators (return a new PersonaState) ----------------------------

export function addPersona(
  state: PersonaState,
  name: string,
  seed?: VaultData,
): PersonaState {
  const persona = makePersona(name, seed ?? DEFAULT_DATA);
  return {
    personas: [...state.personas, persona],
    activePersonaId: persona.id, // newly-added persona becomes active
  };
}

export function deletePersona(
  state: PersonaState,
  id: string,
): PersonaState {
  if (state.personas.length <= 1) return state; // never delete the last one
  const personas = state.personas.filter((p) => p.id !== id);
  const activePersonaId = personas.some((p) => p.id === state.activePersonaId)
    ? state.activePersonaId
    : personas[0].id;
  return { personas, activePersonaId };
}

export function renamePersona(
  state: PersonaState,
  id: string,
  name: string,
): PersonaState {
  return {
    ...state,
    personas: state.personas.map((p) =>
      p.id === id
        ? { ...p, name: clampName(name, p.name), updatedAt: Date.now() }
        : p,
    ),
  };
}

export function setActivePersona(
  state: PersonaState,
  id: string,
): PersonaState {
  if (!state.personas.some((p) => p.id === id)) return state;
  return { ...state, activePersonaId: id };
}

export function updateActivePersonaData(
  state: PersonaState,
  data: VaultData,
): PersonaState {
  return {
    ...state,
    personas: state.personas.map((p) =>
      p.id === state.activePersonaId
        ? { ...p, data, updatedAt: Date.now() }
        : p,
    ),
  };
}
