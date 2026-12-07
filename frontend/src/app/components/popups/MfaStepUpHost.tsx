"use client";

import { useEffect } from "react";
import { setStepUpRunner, setStepUpWaiting } from "@/app/lib/stepUpRunner";
import { useMfaStepUp } from "./useMfaStepUp";

/** Renders the second-factor prompt for the API functions that go through `withStepUp`. Mount it once. */
export function MfaStepUpHost() {
    const { run, popup, waiting } = useMfaStepUp();
    useEffect(() => {
        setStepUpRunner(run);
        return () => setStepUpRunner(null);
    }, [run]);
    useEffect(() => {
        setStepUpWaiting(waiting);
        return () => setStepUpWaiting(false);
    }, [waiting]);
    return <>{popup}</>;
}
