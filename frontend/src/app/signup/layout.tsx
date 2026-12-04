import type { ReactNode } from "react";
import { AuthProviderHintProvider } from "@/app/contexts/AuthProviderHintContext";
import { readAuthProviderHint } from "@/app/lib/authProviderHint";
import { pageTitle } from "@/app/lib/pageTitle";

export const generateMetadata = pageTitle("signup");

// Re-rendered in the background at most once a minute, so the page stays a
// cached static response while its provider buttons follow the deployment.
// Must be a literal; keep in step with AUTH_PROVIDER_HINT_TTL_SECONDS.
export const revalidate = 60;

export default async function Layout({ children }: { children: ReactNode }) {
    return (
        <AuthProviderHintProvider hint={await readAuthProviderHint()}>
            {children}
        </AuthProviderHintProvider>
    );
}
