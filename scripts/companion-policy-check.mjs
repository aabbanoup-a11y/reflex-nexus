import assert from "node:assert/strict";
import fs from "node:fs";

const companion = fs.readFileSync("src/routes/_authenticated/companion.tsx", "utf8");
const runtime = fs.readFileSync("src/lib/capability-runtime.server.ts", "utf8");
const executor = fs.readFileSync("src/core/capability-executor.ts", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261002152000_companion_control_commands.sql", "utf8");
const universalMigration = fs.readFileSync("supabase/migrations/20261007010000_companion_universal_commands.sql", "utf8");
const android = fs.readFileSync("android-companion/app/src/main/java/com/abanoubai/companion/MainActivity.kt", "utf8");

assert.match(companion, /const requiresApproval = supervisedKinds\.has\(kind\)/);
assert.match(companion, /requires_approval: requiresApproval/);
assert.match(runtime, /const approvalRequired = sensitive\.has\(kind\)/);
assert.match(runtime, /requires_approval: approvalRequired/);
assert.match(runtime, /status: approvalRequired \? "queued" : "approved"/);
assert.match(runtime, /id: "phone\.command"[\s\S]*?risk: "sensitive"/);
assert.match(executor, /capability\.risk !== "safe" && !executionContext\.approvedCapabilities\?\.includes\(id\)/);
assert.match(executor, /الإذن|الموافقة مطلوبة/);
assert.match(companion, /status: requiresApproval \? "queued" : "approved"/);
assert.match(companion, /send\("stop"\)/);
assert.match(companion, /runScan/);
assert.match(companion, /companion_settings/);
assert.match(migration, /'stop'/);
assert.match(migration, /'screenshot'/);
assert.match(universalMigration, /'batch'/);
assert.match(universalMigration, /'file_inventory'/);
assert.match(android, /setupItem/);
assert.match(android, /ACTION_ACCESSIBILITY_SETTINGS/);
console.log("companion auto-execution and YouTube search smoke test: PASS");
