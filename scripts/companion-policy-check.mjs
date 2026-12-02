import assert from "node:assert/strict";
import fs from "node:fs";

const companion = fs.readFileSync("src/routes/_authenticated/companion.tsx", "utf8");
const network = fs.readFileSync("src/lib/network.functions.ts", "utf8");
const agentRuntime = fs.readFileSync("src/lib/agent-runtime.server.ts", "utf8");
const runtime = fs.readFileSync("src/lib/capability-runtime.server.ts", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261002152000_companion_control_commands.sql", "utf8");
const universalMigration = fs.readFileSync("supabase/migrations/20261007010000_companion_universal_commands.sql", "utf8");
const android = fs.readFileSync("android-companion/app/src/main/java/com/abanoubai/companion/MainActivity.kt", "utf8");

assert.match(companion, /const requiresApproval = supervisedKinds\.has\(kind\)/);
assert.match(companion, /requires_approval: requiresApproval/);
assert.match(runtime, /const approvalRequired = sensitive\.has\(kind\)/);
assert.match(runtime, /requires_approval: approvalRequired,\s*status: approvalRequired \? "queued" : "approved"/);
assert.match(companion, /status: requiresApproval \? "queued" : "approved"/);
assert.match(agentRuntime, /executeCapabilityText/);
assert.match(agentRuntime, /discoverCapabilities/);
assert.match(runtime, /"type_text"/);
assert.match(companion, /send\("stop"\)/);
assert.match(companion, /runScan/);
assert.match(companion, /companion_settings/);
assert.match(migration, /'stop'/);
assert.match(migration, /'screenshot'/);
assert.match(universalMigration, /'batch'/);
assert.match(universalMigration, /'file_inventory'/);
assert.match(android, /setupItem/);
assert.match(android, /ACTION_ACCESSIBILITY_SETTINGS/);
console.log("companion approval policy and device-control smoke test: PASS");
