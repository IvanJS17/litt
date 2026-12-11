import { NextResponse } from "next/server";
import { INDEXNOW_KEY } from "@/app/lib/searchIndexing";

/**
 * The IndexNow key file (`https://www.indexnow.org/documentation`): a bare
 * key, nothing else, proving LiTT controls `https://litt.asteroitt.com`.
 * The route folder's literal name is the key plus `.txt`
 * (`searchIndexing.ts`'s `INDEXNOW_KEY_PATH`); keep the two in sync if the
 * key ever rotates.
 */
export function GET() {
    return new NextResponse(INDEXNOW_KEY, {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
}
