/**
 * pocketStore.ts
 *
 * Keeps the Travel Pocket (trip limit, end date, amount spent so far) on the phone in secure storage
 * so it survives restarts. It holds amounts and dates only: no keys and no addresses.
 */

import type { PocketState, PocketStore } from "../../src/engine";

import { secureGetItem, secureSetItem } from "./nativeStubs";

const KEY = "nomad.travelpocket.v1";

export const securePocketStore: PocketStore = {
  load: async () => {
    try {
      const raw = await secureGetItem(KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as PocketState | null;
      if (!parsed || typeof parsed !== "object" || typeof parsed.endsAt !== "string" || typeof parsed.limits !== "object") return null;
      return { ...parsed, spent: parsed.spent && typeof parsed.spent === "object" ? parsed.spent : {} };
    } catch {
      return null;
    }
  },
  save: async (state) => {
    await secureSetItem(KEY, state ? JSON.stringify(state) : "");
  },
};
