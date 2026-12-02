"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

export function StatusRefreshButton({ checkedAtLabel }: { checkedAtLabel: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [clicked, setClicked] = useState(false);

  function handleRefresh() {
    setClicked(true);
    startTransition(() => {
      router.refresh();
    });
    setTimeout(() => setClicked(false), 600);
  }

  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
      <span>Verificado às {checkedAtLabel}</span>
      <button
        type="button"
        onClick={handleRefresh}
        disabled={isPending}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-default bg-surface px-3 py-1.5 font-medium text-text-primary transition hover:border-border-strong hover:bg-secondary disabled:opacity-60"
      >
        <RefreshCw
          className={`h-3.5 w-3.5 ${isPending || clicked ? "animate-spin" : ""}`}
        />
        Atualizar
      </button>
    </div>
  );
}
