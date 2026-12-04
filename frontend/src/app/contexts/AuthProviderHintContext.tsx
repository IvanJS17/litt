"use client";

import { createContext, useContext } from "react";
import type { AuthProviderHint } from "@/app/lib/authProviderHint";

const AuthProviderHintContext = createContext<AuthProviderHint | null>(null);

/** Hands the server-rendered provider hint to the sign-in screens below it. */
export function AuthProviderHintProvider({
    hint,
    children,
}: {
    hint: AuthProviderHint | null;
    children: React.ReactNode;
}) {
    return (
        <AuthProviderHintContext.Provider value={hint}>
            {children}
        </AuthProviderHintContext.Provider>
    );
}

/** The server's provider hint, or `null` when it had none. */
export function useAuthProviderHint(): AuthProviderHint | null {
    return useContext(AuthProviderHintContext);
}
