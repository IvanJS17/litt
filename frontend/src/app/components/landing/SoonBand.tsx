import { useLocale, useTranslations } from "next-intl";
import {
    LANDING_BUTTON_SECONDARY,
    LANDING_BUTTON_SIZE,
    LANDING_FOCUS,
    LANDING_RULE,
    LANDING_SECTION,
    LANDING_TAG,
} from "./landingStyles";
import { accessFormHref, SECTION_IDS, type AccessOrigin } from "./landingConstants";
import { SectionHead } from "./SectionHead";

/** "Próximamente": the Departure detail with its ring, and the same words for a screen reader. */
export function SoonTag() {
    const t = useTranslations();
    return (
        <span className="inline-flex w-fit">
            <span aria-hidden="true" className={LANDING_TAG}>
                {t("landing.soon.tag")}
            </span>
            <span className="sr-only">{t("landing.soon.tag")}</span>
        </span>
    );
}

/** "Me interesa": a small link to the questionnaire that says which card sent the visitor. */
function InterestLink({ origen, title }: { origen: AccessOrigin; title: string }) {
    const t = useTranslations();
    const locale = useLocale();
    return (
        <a
            href={accessFormHref(origen, locale)}
            rel="noopener noreferrer"
            className={`inline-flex min-h-11 w-fit items-center rounded-sm text-base text-foreground underline decoration-interactive-border underline-offset-4 ${LANDING_FOCUS}`}
        >
            {t("landing.soon.interest")}
            <span className="sr-only">: {title}</span>
        </a>
    );
}

function SoonItem({
    title,
    body,
    note,
    origen,
}: {
    title: string;
    body: string;
    note?: string;
    origen: AccessOrigin;
}) {
    return (
        <article
            className={`grid content-start gap-2.5 border-b py-7 last:border-b-0 min-[960px]:border-b-0 min-[960px]:pt-10 min-[960px]:pb-0 ${LANDING_RULE}`}
        >
            <SoonTag />
            <h3 className="landing-pretty text-2xl/[1.2] font-semibold text-balance">{title}</h3>
            <p className="landing-pretty text-muted-foreground">{body}</p>
            {note ? (
                <p className="landing-pretty text-[0.9375rem]/[1.5] text-muted-foreground">{note}</p>
            ) : null}
            <InterestLink origen={origen} title={title} />
        </article>
    );
}

/**
 * The second spotlight: intake for in-house legal teams. It has its own
 * surface (the sheet of the law citation) and its own button, because it is
 * not a feature of the firm's product but a track for another audience: the
 * button is the waitlist.
 */
function InhouseSpotlight() {
    const t = useTranslations();
    const locale = useLocale();
    return (
        <article
            aria-labelledby="landing-inhouse-title"
            className="mt-[clamp(32px,5vw,64px)] grid gap-6 rounded-2xl bg-surface-sheet p-[clamp(24px,4vw,48px)] shadow-elev-float min-[960px]:grid-cols-[minmax(0,1fr)_auto] min-[960px]:items-end"
        >
            <div className="grid content-start gap-3">
                <SoonTag />
                <h3
                    id="landing-inhouse-title"
                    className="landing-pretty max-w-[24ch] text-[clamp(1.75rem,1.3rem+1.6vw,2.75rem)]/[1.1] font-semibold text-balance"
                >
                    {t("landing.inhouse.title")}
                </h3>
                <p className="landing-pretty max-w-[52ch] text-muted-foreground">{t("landing.inhouse.body")}</p>
            </div>
            <a
                href={accessFormHref("inhouse", locale)}
                rel="noopener noreferrer"
                className={`${LANDING_BUTTON_SECONDARY} ${LANDING_BUTTON_SIZE} w-full min-[960px]:w-auto`}
            >
                {t("landing.inhouse.join")}
            </a>
        </article>
    );
}

/**
 * CUARTO · Próximamente. A plain section: Donna, LiTT from Claude or ChatGPT
 * and ContextLex MX (row 5 of Funciones) are in production, and the inverted
 * band belongs to Formación. Two news items are left: the connectors, and the
 * in-house waitlist as its own card with its own button.
 */
export function SoonBand() {
    const t = useTranslations();
    return (
        <section
            id={SECTION_IDS.soon}
            aria-labelledby="landing-soon-title"
            className={LANDING_SECTION}
        >
            <div className="landing-wrap">
                <SectionHead
                    marker={t("landing.soon.marker")}
                    id="landing-soon-title"
                    title={t("landing.soon.title")}
                >
                    <p className="landing-pretty mt-4 max-w-[62ch] text-muted-foreground">
                        {t("landing.soon.intro")}
                    </p>
                </SectionHead>

                <div className="mt-[clamp(8px,2vw,16px)] grid grid-cols-1 min-[960px]:max-w-[44rem]">
                    <SoonItem
                        title={t("landing.connectors.title")}
                        body={t("landing.connectors.body")}
                        note={t("landing.connectors.note")}
                        origen="soon-conectores"
                    />
                </div>

                <InhouseSpotlight />
            </div>
        </section>
    );
}
