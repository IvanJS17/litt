import { useTranslations } from "next-intl";
import { CircleAlert, CircleCheck, UserRoundCheck } from "lucide-react";

const MARK = "rounded-[3px] bg-interactive-soft-strong px-0.5 text-inherit";
const REVIEW = ["r1", "r2", "r3"] as const;

/**
 * The example of row 5 (Fuentes legales): the real article 2398 of the Código
 * Civil Federal validated with ContextLex MX, and below it the review of a
 * fictitious letter with three citations. One `img` for a screen reader (the
 * `aria` text says it all); the detail is hidden from it, like `WhyColumns`.
 * No amber: the page keeps it for focus.
 */
export function LawSpecimen() {
    const t = useTranslations();
    const mark = (chunks: React.ReactNode) => <mark className={MARK}>{chunks}</mark>;
    return (
        <figure role="img" aria-label={t("landing.cl.aria")} className="m-0 grid gap-2">
            <div aria-hidden="true" className="grid items-start gap-2">
                <div className="rounded-xl bg-surface-desk p-[clamp(16px,2.4vw,22px)]">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs/[1.4] font-medium text-muted-foreground">
                        <b lang="es" className="font-semibold text-foreground">
                            {t("landing.cl.name")}
                        </b>
                        <span>·</span>
                        <span>{t("landing.cl.code")}</span>
                    </div>
                    <p className="mt-2.5 font-serif text-lg/[1.3] font-semibold">{t("landing.cl.article")}</p>
                    <blockquote lang="es" className="landing-pretty mt-1.5 font-serif text-base/[1.55]">
                        {t.rich("landing.cl.text", { mark })}
                    </blockquote>
                    <p className="mt-3 flex min-h-8 items-center gap-2 border-t border-foreground/14 pt-2.5 text-[13px]/[1.4] font-medium text-foreground">
                        <CircleCheck className="size-[18px] shrink-0" strokeWidth={1.5} />
                        <span>{t("landing.cl.valid")}</span>
                    </p>
                    <p className="text-xs/[1.4] text-muted-foreground">{t("landing.cl.searched")}</p>
                </div>
                <div className="rounded-xl bg-surface-desk p-[clamp(16px,2.4vw,22px)] text-[13px]/[1.4]">
                    <p className="text-xs/[1.4] font-medium text-muted-foreground">
                        <b className="font-semibold text-foreground">{t("landing.cl.review.title")}</b>
                        {" · "}
                        {t("landing.cl.review.doc")}
                    </p>
                    <p className="mt-2 font-semibold text-foreground">{t("landing.cl.review.summary")}</p>
                    <ol className="mt-1.5 list-none p-0">
                        {REVIEW.map((r) => {
                            const verified = r !== "r3";
                            const Icon = verified ? CircleCheck : CircleAlert;
                            return (
                                <li key={r} className="grid gap-0.5 border-t border-foreground/14 py-2.5">
                                    <p className="font-semibold text-foreground">{t(`landing.cl.review.${r}.where`)}</p>
                                    <p className="flex items-center gap-1.5 text-foreground">
                                        <Icon className="size-3.5 shrink-0" strokeWidth={1.5} />
                                        <span>{t(`landing.cl.review.${r}.status`)}</span>
                                    </p>
                                    <p className="text-muted-foreground">{t(`landing.cl.review.${r}.verdict`)}</p>
                                    {r !== "r1" ? (
                                        <p className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                            <UserRoundCheck className="size-3.5 shrink-0" strokeWidth={1.5} />
                                            {t("landing.cl.review.human")}
                                        </p>
                                    ) : null}
                                </li>
                            );
                        })}
                    </ol>
                    <p className="border-t border-foreground/14 pt-2.5 text-xs/[1.4] text-muted-foreground">
                        {t("landing.cl.review.disclaimer")}
                    </p>
                </div>
            </div>
            <figcaption className="px-1 pt-1 text-xs/[1.4] text-muted-foreground">{t("landing.cl.caption")}</figcaption>
        </figure>
    );
}
