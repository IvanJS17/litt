"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import type { NsTranslate } from "@/i18n/Translate";
import Link from "next/link";
import {
  Eye,
  Info,
  Loader2,
  Play,
  Trash2,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { RowActions } from "@/app/components/shared/RowActions";
import { DropdownItem, PillButtonUI } from "@mike/ui";
import { AccessScopeLabel } from "@/app/components/shared/AccessScopeLabel";
import {
  CreatorLabel,
  CreatorLabelSkeleton,
} from "@/app/components/shared/CreatorLabel";
import {
  SkeletonLine,
  TABLE_CHECKBOX_CLASS,
  TableBody,
  TableCell,
  TableEmptyState,
  TableFilters,
  TableHeaderCell,
  TableHeaderRow,
  TableRow,
  TableScrollArea,
  type TableFilterOption,
} from "@/app/components/shared/TablePrimitive";
import { EmptyState } from "@/app/components/ui/empty-state";
import type { ResourceAccessScope } from "@/app/components/shared/types";
import type { Playbook, PlaybookImport } from "@/app/lib/mikeApi";

const NAME_COLUMN = "flex min-w-64 flex-1 items-center pl-3 pr-4";
const CREATOR_COLUMN = "w-36 shrink-0 pr-4";
const ACCESS_COLUMN = "w-32 shrink-0 pr-4";
const TYPE_COLUMN = "w-36 shrink-0 pr-4";
const REPRESENTED_COLUMN = "w-36 shrink-0 pr-4";
const JURISDICTION_COLUMN = "w-40 shrink-0 pr-4";
const RULES_COLUMN = "w-16 shrink-0";
const UPDATED_COLUMN = "w-28 shrink-0";
const ACTIONS_COLUMN = "w-8 shrink-0 justify-end";
const DETAIL_TEXT = "truncate text-xs text-gray-600";
const NAME_LINK_CLASS =
  "flex w-full min-w-0 items-center rounded text-left text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus";

/** Each playbook has its own page, so it can be linked, refreshed and shared. */
export function playbookPath(id: string) {
  return `/playbooks/${id}`;
}
const TABLE_MIN_WIDTH = "min-w-[76rem]";

// Matches the Access column of Workflows: only owners see who a personal
// playbook is shared with, so anyone else it reaches sees "Private (Shared)".
export function accessScope(playbook: Playbook): ResourceAccessScope {
  if (playbook.visibility === "organization") return "organization";
  if (playbook.sharedWith.length > 0 || !playbook.isCreator) return "shared";
  return "private";
}

// Public: open to the whole organization. Private: everything else, whether
// it is its creator's alone or shared with individuals.
type AccessFilter = "public" | "private";

type Filters = {
  creator: string | null;
  access: AccessFilter | null;
  type: string | null;
  represented: string | null;
  jurisdiction: string | null;
};
const NO_FILTERS: Filters = {
  creator: null,
  access: null,
  type: null,
  represented: null,
  jurisdiction: null,
};

function creatorLabel(playbook: Playbook, t: NsTranslate<"playbooks">) {
  return playbook.isCreator
    ? t("playbooks.me")
    : playbook.creatorName?.trim() || t("playbooks.unknown");
}

function listText(values: string[]) {
  return values.join(", ");
}

function filterOptions(values: string[]): TableFilterOption<string>[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }));
}

/** A filter whose value has left the list stops applying. */
function available(value: string | null, options: TableFilterOption<string>[]) {
  return value && options.some((option) => option.value === value)
    ? value
    : null;
}

export type PlaybookActionHandlers = {
  onOpen: (id: string) => void;
  onDetails: (id: string) => void;
  onRun: (id: string) => void;
  onPeople: (playbook: Playbook) => void;
  onDelete: (id: string) => void;
  /** Deletes every selected playbook, after confirmation. */
  onDeleteSelected: () => void;
};

type MenuAction = {
  label: string;
  icon: LucideIcon;
  run: () => void;
  destructive?: boolean;
  disabled?: boolean;
};

/**
 * The one playbook menu: the row button, the row's context menu, and the
 * toolbar's Actions menu all render it, so they always offer the same actions.
 * `playbooks` are the rows it acts on; `onDeselect` is given when they are the
 * current selection.
 */
export function PlaybookActionItems({
  playbooks,
  disabled,
  onActionChosen,
  onDeselect,
  onOpen,
  onDetails,
  onRun,
  onPeople,
  onDelete,
  onDeleteSelected,
}: PlaybookActionHandlers & {
  playbooks: Playbook[];
  disabled: boolean;
  onActionChosen: () => void;
  onDeselect?: () => void;
}) {
  const t = useTranslations();
  const [playbook] = playbooks;
  const actions: MenuAction[] = [
    ...(onDeselect
      ? [{ label: t("playbooks.deselectRows"), icon: X, run: onDeselect }]
      : []),
    ...(playbooks.length > 1
      ? [
          {
            label: t("playbooks.deleteLengthPlaybooks", { length: playbooks.length }),
            icon: Trash2,
            run: onDeleteSelected,
            destructive: true,
            disabled: playbooks.some((item) => !item.canManageAccess),
          },
        ]
      : playbook
        ? [
            { label: t("playbooks.open"), icon: Eye, run: () => onOpen(playbook.id) },
            {
              label: t("playbooks.details"),
              icon: Info,
              run: () => onDetails(playbook.id),
            },
            {
              label: t("playbooks.run"),
              icon: Play,
              run: () => onRun(playbook.id),
              // LiTT: a draft cannot be run until an editor marks it ready.
              disabled: playbook.status === "draft",
            },
            { label: t("playbooks.people"), icon: Users, run: () => onPeople(playbook) },
            {
              label: t("playbooks.delete"),
              icon: Trash2,
              run: () => onDelete(playbook.id),
              destructive: true,
              disabled: !playbook.canManageAccess,
            },
          ]
        : []),
  ];
  return actions.map((action) => (
    <DropdownItem
      key={action.label}
      disabled={disabled || action.disabled}
      variant={action.destructive ? "destructive" : "default"}
      onPointerUp={(event) => {
        // A context menu may open beneath the pointer before the right
        // button is released; that release must not choose an action.
        if (event.button !== 0) event.preventDefault();
      }}
      onSelect={() => {
        onActionChosen();
        action.run();
      }}
    >
      <action.icon aria-hidden="true" className="h-3.5 w-3.5" />
      {action.label}
    </DropdownItem>
  ));
}

export function PlaybookTable({
  playbooks,
  loading,
  error,
  filtered,
  emptyContext = "mine",
  disabled,
  onOpen,
  onDetails,
  onRun,
  onPeople,
  onDelete,
  onDeleteSelected,
  selectedIds,
  onSelect,
  onRetry,
  onImport,
  onCreate,
  creationLocked = false,
  compiling = [],
  showNewImports = true,
}: PlaybookActionHandlers & {
  playbooks: Playbook[];
  loading: boolean;
  error: string | null;
  filtered: boolean;
  emptyContext?: "all" | "mine" | "shared" | "private" | "public";
  disabled: boolean;
  selectedIds: Set<string>;
  onSelect: (ids: Set<string>) => void;
  onRetry: () => void;
  onImport: () => void;
  onCreate: () => void;
  /** Create and import are shown off (the page says why). */
  creationLocked?: boolean;
  /** Imports compiling on the server, drawn as loading rows. */
  compiling?: PlaybookImport[];
  /** A new import becomes the caller's own private playbook. */
  showNewImports?: boolean;
}) {
  const t = useTranslations();
  const tAll = useTranslations();
  const accessFilterOptions: TableFilterOption<AccessFilter>[] = [
    { value: "public", label: t("playbooks.public") },
    { value: "private", label: t("playbooks.private") },
  ];
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);

  const options = useMemo(() => {
    const creators = new Map<string, string>();
    const own = new Set<string>();
    for (const playbook of playbooks) {
      creators.set(playbook.userId, creatorLabel(playbook, tAll));
      if (playbook.isCreator) own.add(playbook.userId);
    }
    return {
      creator: [...creators]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) =>
          own.has(a.value)
            ? -1
            : own.has(b.value)
              ? 1
              : a.label.localeCompare(b.label),
        ),
      type: filterOptions(
        playbooks.flatMap((playbook) => playbook.content.documentTypes),
      ),
      represented: filterOptions(
        playbooks.map((playbook) => playbook.content.representedParty),
      ),
      jurisdiction: filterOptions(
        playbooks.flatMap((playbook) => playbook.content.jurisdictions),
      ),
    };
  }, [playbooks, tAll]);

  // Switching tabs or deleting a playbook can remove a filtered value; the
  // filter then stops applying instead of hiding every row.
  const active: Filters = {
    creator: available(filters.creator, options.creator),
    access: filters.access,
    type: available(filters.type, options.type),
    represented: available(filters.represented, options.represented),
    jurisdiction: available(filters.jurisdiction, options.jurisdiction),
  };

  const displayed = playbooks.filter(
    (playbook) =>
      (!active.creator || playbook.userId === active.creator) &&
      (!active.access ||
        (active.access === "public") ===
          (playbook.visibility === "organization")) &&
      (!active.type ||
        playbook.content.documentTypes.some(
          (value) => value.trim() === active.type,
        )) &&
      (!active.represented ||
        playbook.content.representedParty.trim() === active.represented) &&
      (!active.jurisdiction ||
        playbook.content.jurisdictions.some(
          (value) => value.trim() === active.jurisdiction,
        )),
  );

  function changeFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    onSelect(new Set());
  }

  // A replacement compiles into its playbook's row; a new import has a row of
  // its own until its playbook arrives.
  const replacing = new Set(
    compiling.flatMap((attempt) =>
      attempt.playbookId ? [attempt.playbookId] : [],
    ),
  );
  const newImports = showNewImports
    ? compiling.filter(
        (attempt) =>
          !attempt.playbookId ||
          !playbooks.some((playbook) => playbook.id === attempt.playbookId),
      )
    : [];

  const showFilters = !loading && !error && playbooks.length > 0;

  // A selected row's menu acts on the whole selection, like the toolbar's.
  function renderActions(playbook: Playbook, onActionChosen: () => void) {
    const inSelection = selectedIds.has(playbook.id);
    return (
      <PlaybookActionItems
        playbooks={
          inSelection
            ? displayed.filter((item) => selectedIds.has(item.id))
            : [playbook]
        }
        disabled={disabled}
        onActionChosen={onActionChosen}
        onDeselect={inSelection ? () => onSelect(new Set()) : undefined}
        onOpen={onOpen}
        onDetails={onDetails}
        onRun={onRun}
        onPeople={onPeople}
        onDelete={onDelete}
        onDeleteSelected={onDeleteSelected}
      />
    );
  }

  // No playbook at all (not "none match"): the column header gives way to the
  // explanation and the way to start.
  const nothingYet =
    !loading &&
    !error &&
    !filtered &&
    playbooks.length === 0 &&
    newImports.length === 0;

  return (
    <TableScrollArea>
      <div
        role="table"
        aria-label={t("playbooks.intake.breadcrumb")}
        aria-busy={loading}
        className="flex min-h-full min-w-0 flex-col"
      >
        {nothingYet ? null : (
        <div
          role="rowgroup"
          className={`table-sticky-header sticky top-0 z-[70] ${TABLE_MIN_WIDTH}`}
        >
          <TableHeaderRow role="row" className="min-w-0">
            <TableHeaderCell role="columnheader" className={NAME_COLUMN}>
              <input
                type="checkbox"
                aria-label={t("playbooks.selectAllPlaybooks")}
                className={TABLE_CHECKBOX_CLASS}
                disabled={loading || disabled || !displayed.length}
                checked={
                  displayed.length > 0 &&
                  displayed.every((item) => selectedIds.has(item.id))
                }
                ref={(node) => {
                  if (node)
                    node.indeterminate =
                      displayed.some((item) => selectedIds.has(item.id)) &&
                      !displayed.every((item) => selectedIds.has(item.id));
                }}
                onChange={(event) =>
                  onSelect(
                    event.target.checked
                      ? new Set(displayed.map((item) => item.id))
                      : new Set(),
                  )
                }
              />
              {t("playbooks.name")}
            </TableHeaderCell>
            <TableHeaderCell
              role="columnheader"
              className={`${CREATOR_COLUMN} gap-1`}
            >
              <span>{t("playbooks.creator")}</span>
              {showFilters && (
                <TableFilters
                  label={t("playbooks.filterByCreator")}
                  value={active.creator}
                  allLabel={t("playbooks.allCreators")}
                  widthClassName="w-48"
                  options={options.creator}
                  onChange={(value) => changeFilter("creator", value)}
                />
              )}
            </TableHeaderCell>
            <TableHeaderCell
              role="columnheader"
              className={`${ACCESS_COLUMN} gap-1`}
            >
              <span>{t("playbooks.access")}</span>
              {showFilters && (
                <TableFilters
                  label={t("playbooks.filterByAccess")}
                  value={active.access}
                  allLabel={t("playbooks.allAccess")}
                  widthClassName="w-40"
                  options={accessFilterOptions}
                  onChange={(value) => changeFilter("access", value)}
                />
              )}
            </TableHeaderCell>
            <TableHeaderCell
              role="columnheader"
              className={`${TYPE_COLUMN} gap-1`}
            >
              <span>{t("playbooks.type")}</span>
              {showFilters && (
                <TableFilters
                  label={t("playbooks.filterByDocumentType")}
                  value={active.type}
                  allLabel={t("playbooks.allTypes")}
                  widthClassName="w-48"
                  options={options.type}
                  onChange={(value) => changeFilter("type", value)}
                />
              )}
            </TableHeaderCell>
            <TableHeaderCell
              role="columnheader"
              className={`${REPRESENTED_COLUMN} gap-1`}
            >
              <span>{t("playbooks.represented")}</span>
              {showFilters && (
                <TableFilters
                  label={t("playbooks.filterByRepresentedParty")}
                  value={active.represented}
                  allLabel={t("playbooks.allParties")}
                  widthClassName="w-48"
                  options={options.represented}
                  onChange={(value) => changeFilter("represented", value)}
                />
              )}
            </TableHeaderCell>
            <TableHeaderCell
              role="columnheader"
              className={`${JURISDICTION_COLUMN} gap-1`}
            >
              <span>{t("playbooks.jurisdiction")}</span>
              {showFilters && (
                <TableFilters
                  label={t("playbooks.filterByJurisdiction")}
                  value={active.jurisdiction}
                  allLabel={t("playbooks.allJurisdictions")}
                  widthClassName="w-52"
                  options={options.jurisdiction}
                  onChange={(value) => changeFilter("jurisdiction", value)}
                />
              )}
            </TableHeaderCell>
            <TableHeaderCell role="columnheader" className={RULES_COLUMN}>
              {t("playbooks.rules")}
            </TableHeaderCell>
            <TableHeaderCell role="columnheader" className={UPDATED_COLUMN}>
              {t("playbooks.updated")}
            </TableHeaderCell>
            <TableHeaderCell role="columnheader" className={ACTIONS_COLUMN}>
              <span className="sr-only">{t("playbooks.actions")}</span>
            </TableHeaderCell>
          </TableHeaderRow>
        </div>
        )}
        {loading ? (
          <TableBody role="rowgroup" className={TABLE_MIN_WIDTH}>
            {Array.from({ length: 6 }, (_, index) => (
              <TableRow
                key={index}
                role="row"
                className="min-w-0"
                interactive={false}
              >
                <TableCell role="cell" className={NAME_COLUMN}>
                  <span className="mr-3 h-2.5 w-2.5 shrink-0 rounded bg-gray-200 animate-pulse" />
                  <SkeletonLine className="w-44" />
                </TableCell>
                <TableCell role="cell" className={CREATOR_COLUMN}>
                  <CreatorLabelSkeleton className="w-16" />
                </TableCell>
                <TableCell role="cell" className={ACCESS_COLUMN}>
                  <SkeletonLine className="w-14" />
                </TableCell>
                <TableCell role="cell" className={TYPE_COLUMN}>
                  <SkeletonLine className="w-16" />
                </TableCell>
                <TableCell role="cell" className={REPRESENTED_COLUMN}>
                  <SkeletonLine className="w-16" />
                </TableCell>
                <TableCell role="cell" className={JURISDICTION_COLUMN}>
                  <SkeletonLine className="w-20" />
                </TableCell>
                <TableCell role="cell" className={RULES_COLUMN}>
                  <SkeletonLine className="w-6" />
                </TableCell>
                <TableCell role="cell" className={UPDATED_COLUMN}>
                  <SkeletonLine className="w-20" />
                </TableCell>
                <TableCell role="cell" className={ACTIONS_COLUMN}>
                  <SkeletonLine className="w-4" />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        ) : error ? (
          <TableEmptyState>
            <EmptyState
              tone="error"
              title={t("playbooks.couldnTLoadPlaybooks")}
              description={error}
              action={
                <PillButtonUI tone="white" onClick={onRetry}>
                  {t("playbooks.tryAgain")}
                </PillButtonUI>
              }
            />
          </TableEmptyState>
        ) : playbooks.length === 0 && newImports.length === 0 ? (
          <TableEmptyState>
            <EmptyState
              title={
                filtered
                  ? t("playbooks.noMatchingPlaybooks")
                  : emptyContext === "shared"
                    ? t("playbooks.noSharedPlaybooks")
                    : emptyContext === "public"
                      ? t("playbooks.noPublicPlaybooks")
                      : t("playbooks.noPlaybooksYet")
              }
              description={
                filtered
                  ? t("playbooks.tryAnotherNameOrDescription")
                  : emptyContext === "shared"
                    ? t("playbooks.playbooksSharedWithYourEmail")
                    : emptyContext === "public"
                      ? t("playbooks.playbooksMadePublicToThis")
                      : creationLocked
                        ? t("playbooks.firmNotice.reason")
                        : t("playbooks.turnAWordNegotiationGuide")
              }
              action={
                !filtered &&
                !creationLocked &&
                emptyContext !== "shared" && (
                  <div className="flex items-center gap-2">
                    <PillButtonUI
                      tone="black"
                      onClick={onImport}
                      disabled={disabled || creationLocked}
                    >
                      {t("playbooks.import")}
                    </PillButtonUI>
                    <PillButtonUI
                      tone="white"
                      onClick={onCreate}
                      disabled={disabled || creationLocked}
                    >
                      {t("playbooks.create")}
                    </PillButtonUI>
                  </div>
                )
              }
            />
          </TableEmptyState>
        ) : displayed.length === 0 && newImports.length === 0 ? (
          <TableEmptyState>
            <EmptyState
              title={t("playbooks.noMatchingPlaybooks")}
              description={t("playbooks.adjustTheTableFiltersTo")}
              action={
                <PillButtonUI
                  tone="white"
                  onClick={() => {
                    setFilters(NO_FILTERS);
                    onSelect(new Set());
                  }}
                >
                  {t("playbooks.clearFilters")}
                </PillButtonUI>
              }
            />
          </TableEmptyState>
        ) : (
          <TableBody role="rowgroup" className={TABLE_MIN_WIDTH}>
            {newImports.map((attempt) => {
              const draft = attempt.kind === "draft";
              const name =
                attempt.name?.trim() ||
                attempt.filename.replace(/\.(docx|pdf)$/i, "") ||
                (draft ? t("playbooks.intake.untitled") : t("playbooks.importedPlaybook"));
              return (
                <TableRow
                  key={`import:${attempt.id}`}
                  role="row"
                  aria-busy="true"
                  className="min-w-0"
                  interactive={false}
                >
                  <TableCell role="cell" className={NAME_COLUMN}>
                    {/* In the checkbox's place: nothing to select yet. */}
                    <Loader2
                      aria-hidden="true"
                      className="mr-3 h-2.5 w-2.5 shrink-0 animate-spin text-gray-400 motion-reduce:animate-none"
                    />
                    <span className="min-w-0 truncate text-gray-500" title={name}>
                      <span className="sr-only">
                        {draft ? `${t("playbooks.intake.draftingLabel")} ` : `${t("playbooks.compilingLabel")} `}
                      </span>
                      {name}
                    </span>
                    <span className="ml-2 shrink-0 text-xs text-gray-400" aria-hidden="true">
                      {draft ? t("playbooks.intake.drafting") : t("playbooks.compilingStatus")}
                    </span>
                  </TableCell>
                  <TableCell role="cell" className={CREATOR_COLUMN}>
                    <SkeletonLine className="w-16" />
                  </TableCell>
                  <TableCell role="cell" className={ACCESS_COLUMN}>
                    <SkeletonLine className="w-14" />
                  </TableCell>
                  <TableCell role="cell" className={TYPE_COLUMN}>
                    <SkeletonLine className="w-16" />
                  </TableCell>
                  <TableCell role="cell" className={REPRESENTED_COLUMN}>
                    <SkeletonLine className="w-16" />
                  </TableCell>
                  <TableCell role="cell" className={JURISDICTION_COLUMN}>
                    <SkeletonLine className="w-20" />
                  </TableCell>
                  <TableCell role="cell" className={RULES_COLUMN}>
                    <SkeletonLine className="w-6" />
                  </TableCell>
                  <TableCell role="cell" className={UPDATED_COLUMN}>
                    <SkeletonLine className="w-20" />
                  </TableCell>
                  <TableCell role="cell" className={ACTIONS_COLUMN} />
                </TableRow>
              );
            })}
            {displayed.map((playbook) => (
              <TableRow
                key={playbook.id}
                role="row"
                className="min-w-0"
                selected={selectedIds.has(playbook.id)}
                aria-selected={selectedIds.has(playbook.id)}
                interactive={!disabled}
                rightClickDropdown={
                  disabled
                    ? undefined
                    : (close) => renderActions(playbook, close)
                }
                onClick={() => {
                  if (!disabled) onOpen(playbook.id);
                }}
              >
                <TableCell role="cell" className={NAME_COLUMN}>
                  <input
                    type="checkbox"
                    aria-label={t("playbooks.selectName", { name: playbook.name })}
                    className={TABLE_CHECKBOX_CLASS}
                    disabled={disabled}
                    checked={selectedIds.has(playbook.id)}
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) => {
                      const next = new Set(selectedIds);
                      if (event.target.checked) next.add(playbook.id);
                      else next.delete(playbook.id);
                      onSelect(next);
                    }}
                  />
                  {disabled ? (
                    <span className={NAME_LINK_CLASS} title={playbook.name}>
                      <span className="truncate">{playbook.name}</span>
                    </span>
                  ) : (
                    <Link
                      href={playbookPath(playbook.id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        // A modified click opens a new tab; a plain one opens
                        // the playbook here, through the host.
                        if (
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        )
                          return;
                        event.preventDefault();
                        onOpen(playbook.id);
                      }}
                      className={NAME_LINK_CLASS}
                      title={playbook.name}
                    >
                      <span className="truncate">{playbook.name}</span>
                    </Link>
                  )}
                  {playbook.status === "draft" && (
                    <span className="ml-2 shrink-0 text-xs text-gray-500">
                      {t("playbooks.draft.label")}
                    </span>
                  )}
                  {playbook.isModel && (
                    <span className="ml-2 shrink-0 text-xs text-gray-500">
                      {t("playbooks.model.label")}
                    </span>
                  )}
                  {replacing.has(playbook.id) && (
                    <span
                      role="status"
                      className="ml-2 flex shrink-0 items-center gap-1 text-xs text-gray-400"
                    >
                      <Loader2
                        aria-hidden="true"
                        className="h-3 w-3 animate-spin motion-reduce:animate-none"
                      />
                      {t("playbooks.compilingStatus")}
                    </span>
                  )}
                </TableCell>
                <TableCell role="cell" className={CREATOR_COLUMN}>
                  <CreatorLabel
                    label={creatorLabel(playbook, tAll)}
                    photo={playbook.creatorPhoto}
                    name={playbook.creatorName}
                  />
                </TableCell>
                <TableCell role="cell" className={ACCESS_COLUMN}>
                  <AccessScopeLabel
                    scope={accessScope(playbook)}
                    directGrantCount={
                      playbook.canManageAccess
                        ? playbook.sharedWith.length
                        : undefined
                    }
                  />
                </TableCell>
                <TableCell
                  role="cell"
                  className={`${TYPE_COLUMN} ${DETAIL_TEXT}`}
                  title={listText(playbook.content.documentTypes) || undefined}
                >
                  {listText(playbook.content.documentTypes) || "—"}
                </TableCell>
                <TableCell
                  role="cell"
                  className={`${REPRESENTED_COLUMN} ${DETAIL_TEXT}`}
                  title={playbook.content.representedParty || undefined}
                >
                  {playbook.content.representedParty || "—"}
                </TableCell>
                <TableCell
                  role="cell"
                  className={`${JURISDICTION_COLUMN} ${DETAIL_TEXT}`}
                  title={listText(playbook.content.jurisdictions) || undefined}
                >
                  {listText(playbook.content.jurisdictions) || "—"}
                </TableCell>
                <TableCell role="cell" className={RULES_COLUMN}>
                  {playbook.content.topics.reduce(
                    (sum, topic) => sum + topic.rules.length,
                    playbook.content.rules?.length ?? 0,
                  )}
                </TableCell>
                <TableCell role="cell" className={UPDATED_COLUMN}>
                  <time dateTime={playbook.updatedAt}>
                    {new Date(playbook.updatedAt).toLocaleDateString(
                      undefined,
                      { month: "short", day: "numeric", year: "numeric" },
                    )}
                  </time>
                </TableCell>
                <TableCell role="cell" className={ACTIONS_COLUMN}>
                  {disabled ? (
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 items-center justify-center text-xs text-gray-400"
                    >
                      ···
                    </span>
                  ) : (
                    <RowActions
                      ariaLabel={t("playbooks.actionsForName", { name: playbook.name })}
                      renderItems={(onActionChosen) =>
                        renderActions(playbook, onActionChosen)
                      }
                    />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </div>
    </TableScrollArea>
  );
}
