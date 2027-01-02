# Assembly cost plan

Open **Build it → Steps → Cost plan** below the shopping list. Set the number
of assemblies and enter hardware prices in euros per piece. Add extra
hardware or consumables with a quantity **per assembly**. The preview
and **Download cost CSV** show quantities for the whole batch. A blank
price leaves the line out of the partial total. Enter zero for owned items.

The plan counts installed print instances and takes hardware quantities from
the shopping list. This includes purchased parts and loose supplies such as
the phone stand’s feet. Reference objects and tools are excluded. The browser
stores inputs under the project ID on this device. They stay separate from
project files and version history. No supplier requests are made.

## Assumptions

- One filament rate defaults to €25/kg. The kernel's estimated part mass
  may reflect infill. A default 10% allowance adds material only.
- Each printed part takes an estimated 1.45 minutes per gram before waste,
  rounded to minutes with a 12-minute minimum. The default machine rate is
  €1/hour. Adjust rates to your setup. This estimate excludes labor,
  shipping, taxes and any separate setup charge.
- Material and machine charges each round to cents once per part group
  across the batch. Missing mass, quantity or unit price flags a partial total.
  The CSV includes assumptions, line amounts and a separate summary row.

## Check

Three assemblies with two 10 g pins each use 66 g including 10% waste.
At €25/kg and €1.20/hour the material costs €1.65 and 90 minutes cost
€1.80. Two bearings at €1.05 and four extra bolts at €0.07 per assembly
add €7.14 for the batch, bringing the estimate to **€10.59**.

    node --import ./tests/register-paths.mjs --test tests/assembly-cost.test.ts

For the phone-width browser check run `python scripts/assembly-e2e.py`
with Playwright and Chromium. It exercises the linked lamp controls,
reloads the stored cost inputs and checks the downloaded CSV.
