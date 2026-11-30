"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { WorkforceCaseType } from "@/modules/workforce/cases/types";

export function NewCaseClient() {
  const router = useRouter();
  const [type, setType] = useState<WorkforceCaseType>("IR");
  const [title, setTitle] = useState("");
  const [recipientAgentId, setRecipientAgentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/workforce/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          title,
          recipientAgentId: recipientAgentId.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        case?: { id: string };
        error?: string;
      };
      if (!res.ok || !body.case?.id) throw new Error(body.error || "Could not create draft.");
      router.push(`/cases/${body.case.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
      <label className="block space-y-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Type</span>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as WorkforceCaseType)}
          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="IR">Incident Report</option>
          <option value="NTE">Notice to Explain</option>
        </select>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Title</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Recipient agent id
        </span>
        <input
          value={recipientAgentId}
          onChange={(e) => setRecipientAgentId(e.target.value)}
          required
          placeholder="Agent cuid"
          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
        />
        <span className="text-[11px] text-zinc-500">
          Prefer Workforce → person card → Cases → Issue IR/NTE (recipient is locked). Agent id
          paste is a fallback for admins.
        </span>
      </label>
      {error ? <p className="text-sm text-rose-600">{error}</p> : null}
      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Creating…" : "Create draft"}
      </button>
    </form>
  );
}
