"use client";

import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, Loader2, Plus, Search, X } from "lucide-react";
import { usePageChrome } from "@/app/contexts/PageChromeContext";
import { cn } from "@/app/lib/utils";
import { usePageSurface } from "./PageSheet";
import {
    Dropdown,
    DropdownContent,
    DropdownItem,
    DropdownTrigger,
    HeaderButtonUI,
    HeaderButtonsUI,
    headerButtonClassName,
} from "@mike/ui";
import {
    LIQUID_GLASS_SELECTED_CLASS,
} from "@/app/components/ui/liquid-surface";
import {
    PAGE_HEADER_ROW_CLASS,
    PAGE_HEADER_TITLE_CLASS,
} from "./pageHeaderStyles";
import { useTranslations } from "next-intl";

export interface PageHeaderBreadcrumb {
    label?: ReactNode;
    onClick?: () => void;
    cursor?: "text";
    loading?: boolean;
    skeletonClassName?: string;
    title?: string;
    /** Room for a long label before it is cut (a name that must be read whole). */
    wide?: boolean;
}

type PageHeaderButtonAction = {
    type?: never;
    icon?: ReactNode;
    label?: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    title?: string;
    iconOnly?: boolean;
    tooltip?: ReactNode;
};

type PageHeaderSearchAction = {
    type: "search";
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
};

type PageHeaderNewAction = {
    type: "new";
    onClick?: () => void;
    disabled?: boolean;
    loading?: boolean;
    title?: string;
};

type PageHeaderCustomAction = {
    type: "custom";
    render: ReactNode;
};

export type PageHeaderAction =
    | PageHeaderButtonAction
    | PageHeaderSearchAction
    | PageHeaderNewAction
    | PageHeaderCustomAction;

type MaybePageHeaderAction = PageHeaderAction | null | false | undefined;

type PageHeaderActionGroup =
    | MaybePageHeaderAction[]
    | {
          actions: MaybePageHeaderAction[];
      };

interface PageHeaderProps {
    children?: ReactNode;
    actions?: MaybePageHeaderAction[];
    actionGroups?: PageHeaderActionGroup[];
    shrink?: boolean;
    breadcrumbs?: PageHeaderBreadcrumb[];
    loading?: boolean;
}

export function PageHeader({
    children,
    actions,
    actionGroups,
    shrink = false,
    breadcrumbs,
    loading = false,
}: PageHeaderProps) {
    const { mobileActionsContainer } = usePageChrome();
    const headerContent = breadcrumbs?.length ? (
        <PageHeaderBreadcrumbs items={breadcrumbs} />
    ) : (
        children
    );
    const actionsDisabled =
        loading || !!breadcrumbs?.some((item) => item.loading);
    const actionItems = actions?.filter(isPresentAction) ?? [];
    const groupedActionItems = (
        actionGroups
            ?.map(normalizeActionGroup)
            .filter((group) => group.actions.length > 0) ??
        (actionItems.length > 0 ? [{ actions: actionItems }] : [])
    );
    const hasActions = groupedActionItems.length > 0;
    // On a hoja the buttons drop their pill.
    const onSheet = usePageSurface() === "sheet";

    return (
        <div
            className={cn(
                "flex items-center justify-between",
                // Title 16px in (24px from md up), buttons 16px (20px) from the right.
                "mx-4 md:ml-6 md:mr-5",
                PAGE_HEADER_ROW_CLASS,
                shrink && "shrink-0",
            )}
        >
            {headerContent}
            {hasActions && (
                <div className="ml-auto hidden shrink-0 items-center gap-3 pl-4 md:flex">
                    <PageHeaderActionGroups
                        groupedActionItems={groupedActionItems}
                        actionsDisabled={actionsDisabled}
                        plain={onSheet}
                    />
                </div>
            )}
            {hasActions &&
                mobileActionsContainer &&
                createPortal(
                    <div className="flex min-w-0 items-center justify-end gap-3 overflow-visible py-2 -my-2">
                        <PageHeaderActionGroups
                            groupedActionItems={groupedActionItems}
                            actionsDisabled={actionsDisabled}
                        />
                    </div>,
                    mobileActionsContainer,
                )}
        </div>
    );
}

function PageHeaderActionGroups({
    groupedActionItems,
    actionsDisabled,
    plain = false,
}: {
    groupedActionItems: {
        actions: PageHeaderAction[];
    }[];
    actionsDisabled: boolean;
    /** Without the pill, on a hoja. */
    plain?: boolean;
}) {
    return (
        <>
            {groupedActionItems.map((group, groupIndex) => (
                <HeaderButtonsUI
                    key={groupIndex}
                    surface={plain ? "plain" : "pill"}
                >
                    {group.actions.map((action, index) => (
                        <PageHeaderActionRenderer
                            key={index}
                            action={action}
                            disabled={actionsDisabled}
                        />
                    ))}
                </HeaderButtonsUI>
            ))}
        </>
    );
}

function normalizeActionGroup(group: PageHeaderActionGroup) {
    if (Array.isArray(group)) {
        return {
            actions: group.filter(isPresentAction),
        };
    }
    return {
        actions: group.actions.filter(isPresentAction),
    };
}

function isPresentAction(action: MaybePageHeaderAction): action is PageHeaderAction {
    return Boolean(action);
}

function PageHeaderActionRenderer({
    action,
    disabled,
}: {
    action: PageHeaderAction;
    disabled: boolean;
}) {
    switch (action.type) {
        case "search":
            return (
                <PageHeaderSearchActionControl
                    action={action}
                    disabled={disabled}
                />
            );
        case "new":
            return (
                <PageHeaderNewActionControl
                    action={action}
                    disabled={disabled}
                />
            );
        case "custom":
            return (
                <span
                    className={cn(
                        "inline-flex h-7 items-center",
                        disabled && "pointer-events-none opacity-40",
                    )}
                >
                    {action.render}
                </span>
            );
        default:
            return (
                <PageHeaderButtonActionControl
                    action={action}
                    disabled={disabled}
                />
            );
    }
}

function PageHeaderButtonActionControl({
    action,
    disabled,
}: {
    action: PageHeaderButtonAction;
    disabled: boolean;
}) {
    const iconOnly = action.iconOnly ?? !action.label;
    return (
        <div className={action.tooltip ? "relative group" : undefined}>
            <HeaderButtonUI
                onClick={action.onClick}
                disabled={disabled || action.disabled}
                title={action.title}
                aria-label={action.title}
                iconOnly={iconOnly}
            >
                {action.icon}
                {action.label}
            </HeaderButtonUI>
            {action.tooltip && (
                <div className="pointer-events-none absolute right-0 top-full mt-1.5 z-10 hidden items-center whitespace-nowrap rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs text-white shadow-lg group-hover:flex">
                    {action.tooltip}
                </div>
            )}
        </div>
    );
}

function PageHeaderNewActionControl({
    action,
    disabled,
}: {
    action: PageHeaderNewAction;
    disabled: boolean;
}) {
    const title = action.title ?? "New";
    return (
        <HeaderButtonUI
            onClick={action.onClick}
            disabled={disabled || action.disabled || action.loading}
            title={title}
            aria-label={title}
            iconOnly
        >
            {action.loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
                <Plus className="h-4 w-4" />
            )}
        </HeaderButtonUI>
    );
}

function PageHeaderSearchActionControl({
    action,
    disabled,
}: {
    action: PageHeaderSearchAction;
    disabled: boolean;
}) {
    const t = useTranslations();
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const placeholder = action.placeholder ?? t("shared.pageHeader.search");
    const hasValue = action.value.length > 0;
    const expanded = open || hasValue;

    useEffect(() => {
        function handleClick(e: MouseEvent) {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        if (open) document.addEventListener("mousedown", handleClick);
        return () => document.removeEventListener("mousedown", handleClick);
    }, [open]);

    return (
        <div ref={ref} className="relative flex items-center">
            {expanded ? (
                <div
                    className={cn(
                        headerButtonClassName({
                            className:
                                "cursor-text justify-start gap-2 px-3 text-gray-700 hover:text-gray-700",
                        }),
                        `w-56 sm:w-80 ${LIQUID_GLASS_SELECTED_CLASS}`,
                    )}
                >
                    <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                    <input
                        autoFocus={open}
                        type="text"
                        placeholder={placeholder}
                        value={action.value}
                        onChange={(e) => action.onChange(e.target.value)}
                        onFocus={() => setOpen(true)}
                        className="flex-1 text-sm text-gray-700 placeholder:text-gray-400 outline-none bg-transparent"
                    />
                    {hasValue && (
                        <button
                            type="button"
                            onClick={() => {
                                action.onChange("");
                                setOpen(false);
                            }}
                            disabled={disabled}
                            aria-label={t("shared.pageHeader.clearSearch")}
                            className="shrink-0 rounded-full p-0.5 text-gray-400 transition-colors hover:bg-black/5 hover:text-gray-600"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    )}
                </div>
            ) : (
                <HeaderButtonUI
                    onClick={() => setOpen(true)}
                    disabled={disabled}
                    iconOnly
                    title={placeholder}
                    aria-label={placeholder}
                >
                    <Search className="h-4 w-4" />
                </HeaderButtonUI>
            )}
        </div>
    );
}

function PageHeaderBreadcrumbs({ items }: { items: PageHeaderBreadcrumb[] }) {
    const t = useTranslations();
    const containerRef = useRef<HTMLDivElement>(null);
    const measurementRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const ellipsisMeasurementRef = useRef<HTMLSpanElement>(null);
    const [visibleIndices, setVisibleIndices] = useState<number[]>(() =>
        items.map((_, index) => index),
    );
    const parent = [...items]
        .slice(0, -1)
        .reverse()
        .find((item) => item.onClick);

    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const measure = () => {
            if (!window.matchMedia("(min-width: 640px)").matches) {
                setVisibleIndices(items.map((_, index) => index));
                return;
            }

            const availableWidth = container.clientWidth;
            const widths = items.map(
                (_, index) =>
                    measurementRefs.current[index]?.getBoundingClientRect()
                        .width ?? 0,
            );
            const ellipsisWidth =
                ellipsisMeasurementRef.current?.getBoundingClientRect().width ??
                32;
            const plans = breadcrumbVisibilityPlans(items.length);
            const next =
                plans.find(
                    (plan) =>
                        breadcrumbPlanWidth(
                            plan,
                            widths,
                            ellipsisWidth,
                        ) <= availableWidth,
                ) ?? [Math.max(0, items.length - 1)];
            setVisibleIndices((current) =>
                current.length === next.length &&
                current.every((value, index) => value === next[index])
                    ? current
                    : next,
            );
        };

        const frame = requestAnimationFrame(measure);
        if (typeof ResizeObserver === "undefined") {
            return () => cancelAnimationFrame(frame);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(container);
        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
        };
    }, [items]);

    const entries = collapsedBreadcrumbEntries(items, visibleIndices);

    return (
        <div
            ref={containerRef}
            data-slot="page-header-title"
            className={cn(
                "relative flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden",
                PAGE_HEADER_TITLE_CLASS,
            )}
        >
            {parent?.onClick && (
                <button
                    type="button"
                    onClick={parent.onClick}
                    // A whole 44 px square for a thumb (the row clips
                    // anything drawn outside it, so the button is the target).
                    className="-ml-3 grid size-11 shrink-0 place-items-center rounded-full text-gray-500 transition-colors hover:text-gray-700 active:bg-interactive-soft-strong sm:hidden"
                    title={parent.title ?? t("shared.pageHeader.back")}
                    aria-label={parent.title ?? t("shared.pageHeader.back")}
                >
                    <ChevronLeft className="h-5 w-5" />
                </button>
            )}
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                {entries.map((entry) =>
                    entry.type === "item" ? (
                        <BreadcrumbItem
                            key={`item-${entry.index}`}
                            item={entry.item}
                            current={entry.index === items.length - 1}
                        />
                    ) : (
                        <CollapsedBreadcrumbGroup
                            key={`collapsed-${entry.startIndex}`}
                            items={entry.items}
                        />
                    ),
                )}
            </div>
            <div
                aria-hidden
                className="pointer-events-none invisible absolute flex w-max items-center gap-1.5"
            >
                {items.map((item, index) => (
                    <span
                        key={index}
                        ref={(element) => {
                            measurementRefs.current[index] = element;
                        }}
                        className="flex"
                    >
                        <BreadcrumbItem
                            item={item}
                            current={index === items.length - 1}
                        />
                    </span>
                ))}
                <span
                    ref={ellipsisMeasurementRef}
                    className="hidden shrink-0 items-center gap-1.5 sm:flex"
                >
                    <span>…</span>
                    <span className="text-gray-300">›</span>
                </span>
            </div>
        </div>
    );
}

function breadcrumbVisibilityPlans(itemCount: number): number[][] {
    if (itemCount <= 1) return [[0].filter((index) => index < itemCount)];
    const current = itemCount - 1;
    const candidates = [
        Array.from({ length: itemCount }, (_, index) => index),
        [0, 1, 2, current - 2, current - 1, current],
        [0, 1, current - 1, current],
        [1, current - 1, current],
        [current - 1, current],
        [current],
    ];
    const seen = new Set<string>();
    return candidates.flatMap((candidate) => {
        const plan = [...new Set(candidate)]
            .filter((index) => index >= 0 && index < itemCount)
            .sort((a, b) => a - b);
        if (!plan.includes(current)) plan.push(current);
        const key = plan.join(",");
        if (seen.has(key)) return [];
        seen.add(key);
        return [plan];
    });
}

function breadcrumbPlanWidth(
    visibleIndices: number[],
    itemWidths: number[],
    ellipsisWidth: number,
) {
    const visible = new Set(visibleIndices);
    let entryCount = visibleIndices.length;
    let hiddenGroupCount = 0;
    let insideHiddenGroup = false;
    for (let index = 0; index < itemWidths.length; index += 1) {
        if (visible.has(index)) {
            insideHiddenGroup = false;
        } else if (!insideHiddenGroup) {
            hiddenGroupCount += 1;
            entryCount += 1;
            insideHiddenGroup = true;
        }
    }
    const visibleWidth = visibleIndices.reduce(
        (total, index) => total + (itemWidths[index] ?? 0),
        0,
    );
    return (
        visibleWidth +
        hiddenGroupCount * ellipsisWidth +
        Math.max(0, entryCount - 1) * 6
    );
}

type CollapsedBreadcrumbEntry =
    | {
          type: "item";
          index: number;
          item: PageHeaderBreadcrumb;
      }
    | {
          type: "collapsed";
          startIndex: number;
          items: PageHeaderBreadcrumb[];
      };

function collapsedBreadcrumbEntries(
    items: PageHeaderBreadcrumb[],
    visibleIndices: number[],
): CollapsedBreadcrumbEntry[] {
    const visible = new Set(visibleIndices);
    visible.add(items.length - 1);
    const entries: CollapsedBreadcrumbEntry[] = [];
    let index = 0;
    while (index < items.length) {
        if (visible.has(index)) {
            entries.push({ type: "item", index, item: items[index] });
            index += 1;
            continue;
        }
        const startIndex = index;
        const collapsed: PageHeaderBreadcrumb[] = [];
        while (index < items.length && !visible.has(index)) {
            collapsed.push(items[index]);
            index += 1;
        }
        entries.push({ type: "collapsed", startIndex, items: collapsed });
    }
    return entries;
}

function CollapsedBreadcrumbGroup({
    items,
}: {
    items: PageHeaderBreadcrumb[];
}) {
    const t = useTranslations();
    return (
        <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
            <Dropdown>
                <DropdownTrigger asChild>
                    <button
                        type="button"
                        className="text-gray-500 transition-colors hover:text-gray-700"
                        aria-label={t("shared.pageHeader.showCollapsedBreadcrumbs")}
                        title={t("shared.pageHeader.showPath")}
                    >
                        …
                    </button>
                </DropdownTrigger>
                <DropdownContent
                    align="start"
                    className="min-w-44 p-1 font-sans"
                >
                    {items.map((item, index) => (
                        <DropdownItem
                            key={index}
                            disabled={!item.onClick}
                            onSelect={item.onClick}
                            className="max-w-72 truncate"
                            title={
                                item.title ??
                                (typeof item.label === "string"
                                    ? item.label
                                    : undefined)
                            }
                        >
                            {item.label}
                        </DropdownItem>
                    ))}
                </DropdownContent>
            </Dropdown>
            <span className="text-gray-300">›</span>
        </span>
    );
}

function BreadcrumbItem({
    item,
    current,
}: {
    item: PageHeaderBreadcrumb;
    current: boolean;
}) {
    // A long name is cut with an ellipsis; then the tooltip shows the whole
    // name in place of the crumb's action hint ("Back to …"). Measured when
    // the pointer or focus arrives, since that is when a tooltip is read.
    const fullLabel = typeof item.label === "string" ? item.label : undefined;
    const [labelCut, setLabelCut] = useState(false);
    const measureLabelCut = (event: { currentTarget: HTMLElement }) => {
        const element = event.currentTarget;
        setLabelCut(element.scrollWidth > element.clientWidth + 1);
    };
    const tooltip =
        labelCut && fullLabel ? fullLabel : (item.title ?? fullLabel);
    const content = item.loading ? (
        <div
            className={cn(
                // The height of a line of the title, so the header does not
                // shift when the name arrives.
                "h-5 rounded bg-gray-100 animate-pulse",
                item.skeletonClassName ?? "w-32",
            )}
        />
    ) : (
        <>
            <span
                className={cn(
                    "truncate",
                    item.cursor === "text" && "cursor-text",
                )}
            >
                {item.label}
            </span>
        </>
    );

    const className = cn(
        "min-w-0 truncate transition-colors",
        item.cursor === "text" && "cursor-text",
        current
            ? cn(
                  "text-gray-900",
                  item.onClick && "cursor-pointer hover:text-gray-600",
              )
            : item.onClick
              ? "text-gray-500 hover:text-gray-700"
              : "text-gray-500",
    );
    const wrapperClassName = cn(
        "min-w-0 items-center gap-1.5",
        current
            ? "flex min-w-[4rem] flex-1 overflow-hidden"
            : cn("hidden shrink-0 sm:flex", item.wide ? "max-w-96" : "max-w-56"),
    );

    return (
        <span className={wrapperClassName}>
            {current && !item.onClick ? (
                <span
                    className={cn(className, "block w-full")}
                    title={tooltip}
                    onPointerEnter={measureLabelCut}
                >
                    {content}
                </span>
            ) : item.onClick ? (
                <button
                    type="button"
                    onClick={item.onClick}
                    className={cn(
                        className,
                        current && "block w-full truncate text-left",
                        // The large title of a phone is also the button that
                        // renames: 44 px tall for a thumb.
                        current && "max-md:py-1.5",
                    )}
                    title={tooltip}
                    onPointerEnter={measureLabelCut}
                    onFocus={measureLabelCut}
                >
                    {content}
                </button>
            ) : (
                <span
                    className={className}
                    title={labelCut ? fullLabel : undefined}
                    onPointerEnter={measureLabelCut}
                >
                    {content}
                </span>
            )}
            {!current && <span className="shrink-0 text-gray-300">›</span>}
        </span>
    );
}
