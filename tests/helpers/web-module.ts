import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * What `vi.mock` has to name to replace a package that is installed under web/ only: its file
 * there, or, in CI's root job, which doesn't install those, the bare name.
 */
export function webModule(name: string, file: string): string {
  const path = fileURLToPath(new URL(`../../web/node_modules/${file}`, import.meta.url));
  return existsSync(path) ? path : name;
}
