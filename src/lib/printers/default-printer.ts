// The default printer, inlined.
//
// `catalog.ts` carries all 28 machines plus the grouped selector and keep-out helpers. The
// store needs exactly one of them to boot, so that single profile lives here and the full
// catalog is fetched only when the user actually opens the printer selector or Build it.
// `catalog.ts` asserts in development that this copy still matches the real entry.

export const DEFAULT_PRINTER_ID = "bambu-p1s";

/** Mirrors `getPrinter(DEFAULT_PRINTER_ID)` — see the dev-time check in `catalog.ts`. */
export const DEFAULT_PRINTER = {
  id: DEFAULT_PRINTER_ID,
  label: "Bambu Lab P1S",
  bed: [256, 256, 250] as [number, number, number],
  /** Front-left nozzle-wipe cutter pocket the slicer refuses to place objects inside. */
  exclude: [[0, 0, 18, 28]] as Array<[number, number, number, number]>,
};
