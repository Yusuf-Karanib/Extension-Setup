import { getSupabaseClient } from "./supabase";
import {
  VAULT_SCHEMA_DESCRIPTION,
  type PartialVaultData,
  type TabId,
} from "./vault";

export type DocumentHint = "auto" | TabId;

export interface ParseResult {
  vault: PartialVaultData;
  detectedDomain?: TabId;
  rawResponse?: unknown;
}

const EDGE_FUNCTION_NAME = "parse-document";
const MAX_TEXT_LENGTH = 30_000;

/**
 * Send extracted document text to the Supabase Edge Function `parse-document`,
 * which uses an LLM to map the text into our Universal Vault schema.
 */
export async function parseDocumentText(
  text: string,
  hint: DocumentHint = "auto",
): Promise<ParseResult> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then rebuild.",
    );
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("The PDF didn't contain any extractable text.");
  }

  const truncated =
    trimmed.length > MAX_TEXT_LENGTH
      ? trimmed.slice(0, MAX_TEXT_LENGTH)
      : trimmed;

  const { data, error } = await client.functions.invoke(EDGE_FUNCTION_NAME, {
    body: {
      text: truncated,
      hint,
      schema: VAULT_SCHEMA_DESCRIPTION,
    },
  });

  if (error) {
    if (error.message?.includes("Failed to fetch") || error.message?.includes("FunctionsFetchError")) {
      throw new Error(
        `Couldn't reach the '${EDGE_FUNCTION_NAME}' Edge Function. Make sure it's deployed to your Supabase project.`,
      );
    }
    throw new Error(error.message || "Edge function returned an error.");
  }

  if (!data || typeof data !== "object") {
    throw new Error("Edge function returned an unexpected response.");
  }

  const payload = data as {
    vault?: PartialVaultData;
    detectedDomain?: TabId;
    error?: string;
  };

  if (payload.error) {
    throw new Error(payload.error);
  }

  return {
    vault: payload.vault ?? {},
    detectedDomain: payload.detectedDomain,
    rawResponse: data,
  };
}
