import "dotenv/config";
import "../instrument";
import { AppError } from "../lib/appError";
import { createServerSupabase } from "../lib/supabase";
import {
  flushReports,
  reportError,
  setOperation,
} from "../lib/observability/report";
import { syncSkillCatalog } from "../lib/skillCatalogSync";

async function main() {
  setOperation("skills.sync");
  const result = await syncSkillCatalog(createServerSupabase());
  console.log(
    `Synced ${result.skills} Mike skills and ${result.assets} assets from ${result.sourceCommit}`,
  );
}

void main().catch(async (error) => {
  // The sync's own failure (a git fetch, an upload, the replace RPC) is the
  // cause, so its code reaches the report as failure_code under one kind. The
  // reported object is also what gets logged, so the log line keeps its stack.
  const failure = new AppError(
    "skills.sync_failed",
    "Mike skill sync failed",
    { cause: error },
  );
  reportError(failure, { tags: { component: "skill-sync" }, level: "fatal" });
  console.error("Mike skill sync failed", failure);
  await flushReports();
  process.exit(1);
});
