/**
 * Which mailbox a row belongs to: the firm's (rules and messages with no
 * `mailbox_user_id`) or one authorized person's personal mailbox. One place
 * decides it, so a firm query can never read a personal row and the reverse.
 */

export type Scope = { orgId: string; userId: string | null };

type Filterable = { eq(column: string, value: string): Filterable; is(column: string, value: null): Filterable };

export const mailboxTable = (scope: Scope) => (scope.userId ? "email_intake_personal_mailboxes" : "email_intake_mailboxes");

/** The mailbox row of this scope (the firm's has one row per firm; a personal one per person). */
export function ofMailbox<Q>(query: Q, scope: Scope): Q {
  const base = (query as unknown as Filterable).eq("org_id", scope.orgId);
  return (scope.userId ? base.eq("user_id", scope.userId) : base) as unknown as Q;
}

/** The rules or messages of this scope. */
export function ofScope<Q>(query: Q, scope: Scope): Q {
  const base = (query as unknown as Filterable).eq("org_id", scope.orgId);
  return (scope.userId ? base.eq("mailbox_user_id", scope.userId) : base.is("mailbox_user_id", null)) as unknown as Q;
}
