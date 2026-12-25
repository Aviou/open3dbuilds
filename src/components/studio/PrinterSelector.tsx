"use client";

// Searchable, brand-grouped printer selector covering the whole catalog.
//
// A 28-entry flat <select> is slow to read and slower to scan, so this is a popover with a
// type-ahead filter and one group header per brand. The published build volume and any
// slicer keep-out pocket are shown inline, because those two facts are exactly what change
// the plate layout.

import React, { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Printer, Search, SquareDashed } from "lucide-react";
import { useWorkbenchStore } from "@/stores/useWorkbenchStore";
import { getPrinter, groupedPrinters, PRINTER_CATALOG } from "@/lib/printers/catalog";

export function PrinterSelector({ compact = false }: { compact?: boolean }) {
  const printerId = useWorkbenchStore((s) => s.printerId);
  const setPrinterById = useWorkbenchStore((s) => s.setPrinterById);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const active = getPrinter(printerId);
  const groups = useMemo(() => groupedPrinters(query), [query]);
  const matchCount = groups.reduce((acc, g) => acc + g.printers.length, 0);

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="printer-selector-btn"
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
          window.setTimeout(() => searchRef.current?.focus(), 10);
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border border-black/12 bg-white px-2.5 text-left transition hover:border-black/25 ${
          compact ? "h-8" : "h-9"
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Printer className="h-3.5 w-3.5 shrink-0 text-[#00000088]" />
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-[#000000e6]">
              {active.brand} {active.model}
            </span>
            {!compact && (
              <span className="block truncate text-[10.5px] text-[#00000077] font-mono-num">
                {active.bed.join(" × ")} mm · {active.nozzleDefault} mm nozzle
              </span>
            )}
          </span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#00000066] transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            data-testid="printer-selector-panel"
            className="o3d-drawer absolute right-0 z-50 mt-1 flex max-h-[340px] w-[286px] flex-col overflow-hidden"
          >
            <div className="flex items-center gap-1.5 border-b border-black/8 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#00000066]" />
              <input
                ref={searchRef}
                data-testid="printer-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${PRINTER_CATALOG.length} printers…`}
                className="h-6 w-full bg-transparent text-[12.5px] outline-none placeholder:text-[#00000055]"
              />
              <span
                data-testid="printer-match-count"
                className="shrink-0 font-mono-num text-[10.5px] text-[#00000077]"
              >
                {matchCount}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto px-1.5 py-1.5">
              {groups.length === 0 && (
                <div className="px-2 py-3 text-center text-[12px] text-[#00000077]">
                  No printer matches “{query}”.
                </div>
              )}
              {groups.map((group) => (
                <div key={group.brand} className="mb-1">
                  <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#00000066]">
                    {group.brand}
                  </div>
                  {group.printers.map((p) => {
                    const selected = p.id === printerId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`printer-option-${p.id}`}
                        onClick={() => {
                          setPrinterById(p.id);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left transition ${
                          selected ? "bg-[#e7f2fc]" : "hover:bg-black/[0.04]"
                        }`}
                      >
                        <span className="min-w-0">
                          <span
                            className={`block truncate text-[12px] font-medium ${
                              selected ? "text-[#1757ac]" : "text-[#000000dd]"
                            }`}
                          >
                            {p.model}
                          </span>
                          <span className="flex items-center gap-1 text-[10px] text-[#00000077] font-mono-num">
                            {p.bed.join("×")} mm
                            {p.exclude && (
                              <span
                                className="inline-flex items-center gap-0.5 text-[#b07400]"
                                title="This printer has a slicer keep-out zone"
                              >
                                <SquareDashed className="h-2.5 w-2.5" />
                                keep-out
                              </span>
                            )}
                          </span>
                        </span>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[#1757ac]" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
