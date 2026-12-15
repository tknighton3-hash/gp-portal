// Builds lib/geo/cities.json from the GeoNames-based `all-the-cities` package.
// Run with `npm run gazetteer` after changing the threshold or the extra towns.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const cities = require("all-the-cities");

const MIN_POP = 40000;
// Smaller towns that GP folders mention as a base.
const EXTRA = new Set(["Needham", "Park City", "Bozeman", "Missoula", "Chapel Hill", "Greenwich", "Palo Alto",
  "Menlo Park", "Boulder", "Jackson", "Westport", "Darien", "Stamford", "Sausalito", "Aspen", "Lake Forest",
  "Zug", "Luxembourg", "Monaco", "Ghent", "Gent", "Newport Beach", "Wellesley", "Scottsdale", "Naples", "Bethesda"]);

const out = cities
  .filter((c) => c.population >= MIN_POP || EXTRA.has(c.name))
  .map((c) => [c.name, c.country, c.adminCode, +c.loc.coordinates[1].toFixed(3), +c.loc.coordinates[0].toFixed(3), c.population]);
writeFileSync(new URL("../lib/geo/cities.json", import.meta.url), JSON.stringify(out));
console.log(`${out.length} places`);
