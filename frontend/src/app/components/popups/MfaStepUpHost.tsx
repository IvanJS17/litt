"use client";

import { useEffect } from "react";
import { setStepUpRunner } from "@/app/lib/stepUpRunner";
import { useMfaStepUp } from "./useMfaStepUp";

/** Renders the second-factor prompt for the API functions that go through `withStepUp`. Mount it once. */
export function MfaStepUpHost() {
    const { run, popup } = useMfaStepUp();
    useEffect(() => {
        setStepUpRunner(run);
        return () => setStepUpRunner(null);
    }, [run]);
    return <>{popup}</>;
}
