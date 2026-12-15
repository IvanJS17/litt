"use client";

import { Suspense } from "react";
import { AuthProvider } from "@/app/contexts/AuthContext";
import { UserProfileProvider } from "@/app/contexts/UserProfileContext";
import { MfaLoginGate } from "@/app/components/shared/MfaLoginGate";
import { FullScreenLoader } from "@/app/components/shared/FullScreenLoader";
import { OnboardingGate } from "@/app/components/auth/OnboardingGate";
import { useInputModalityUI } from "@mike/ui";
import { AppToasts } from "@/app/components/ui/toast";
import { MfaStepUpHost } from "@/app/components/popups/MfaStepUpHost";

export function Providers({ children }: { children: React.ReactNode }) {
    useInputModalityUI();
    return (
        <AuthProvider>
            <UserProfileProvider>
                <Suspense fallback={<FullScreenLoader />}>
                    <MfaLoginGate>
                        <OnboardingGate>{children}</OnboardingGate>
                    </MfaLoginGate>
                </Suspense>
                <AppToasts />
                <MfaStepUpHost />
            </UserProfileProvider>
        </AuthProvider>
    );
}
