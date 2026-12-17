// Run bar detection on local photo files (JPEG or PNG).
import { readFileSync } from "node:fs";
import { boxOfLocal } from "./boxof-node.ts";
for (const f of process.argv.slice(2)) console.log(f.split(/[\\/]/).pop(), boxOfLocal(new Uint8Array(readFileSync(f))));
