import { INSTITUTIONEN } from "../src/lib/institutions";
import { writeInstitutionIndex } from "../src/lib/store";

const result = writeInstitutionIndex();
console.log(`Institutionsfilter für ${Object.keys(result).length} Dokumente vorbereitet:`);
for (const { id, label } of INSTITUTIONEN) {
  console.log(`  ${label}: ${Object.values(result).filter((ids) => ids.includes(id)).length}`);
}
