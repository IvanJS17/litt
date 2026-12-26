// The person's own file name convention (docs/download-naming.md), from
// Settings > File names. Stored in user_profiles.download_naming; null means
// "use the included one". It governs the personal workspace only; a firm's
// workspace uses the firm's. The resolution lives in lib/downloadNamingStore.
import { downloadNamingSettings, parseDownloadNamingBody } from "../../lib/downloadNaming";
import { readUserDownloadNaming, saveUserDownloadNaming } from "../../lib/downloadNamingStore";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { type Db } from "./user.shared";

type Settings = ReturnType<typeof downloadNamingSettings>;

export async function getDownloadNaming(db: Db, userId: string): Promise<ServiceResult<Settings>> {
    try {
        return ok(downloadNamingSettings(await readUserDownloadNaming(db, userId)));
    } catch (error) {
        return internalFailure(error);
    }
}

export async function saveDownloadNaming(db: Db, userId: string, body: unknown): Promise<ServiceResult<Settings>> {
    const parsed = parseDownloadNamingBody(body);
    if (!parsed.ok) return failure("validation", parsed.detail);
    try {
        if (!(await saveUserDownloadNaming(db, userId, parsed.naming))) return failure("not_found", "Profile not found");
        return ok(downloadNamingSettings(parsed.naming));
    } catch (error) {
        return internalFailure(error);
    }
}
