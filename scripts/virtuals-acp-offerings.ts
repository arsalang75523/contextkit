import { acpExpectedOfferings } from "../src/lib/virtuals-acp-catalog";

console.log(JSON.stringify(acpExpectedOfferings().map(({ name, registry, operations }) => ({
  name, ...registry, operations
})), null, 2));
