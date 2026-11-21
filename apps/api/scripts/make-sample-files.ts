/**
 * Writes small sample files for trying the viewers and the quote flow by hand:
 * a two-layer Gerber ZIP (with outline and drill) and a 40 x 30 x 20 mm STL.
 *   npx tsx scripts/make-sample-files.ts <output folder>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { binaryStl, boxTriangles, gerberSet, zipOf } from '../tests/fixtures/make';

const out = path.resolve(process.argv[2] ?? 'sample-files');
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'sample-board.zip'), await zipOf(gerberSet({ outline: true, drill: true })));
writeFileSync(path.join(out, 'sample-bracket.stl'), binaryStl(boxTriangles(40, 30, 20)));
console.log(`Sample files written to ${out}`);
