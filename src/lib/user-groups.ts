import { and, count, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { db } from "./db";
import { withNumbers } from "./numbers";
import { entra_groups, permission_groups, user_access, user_groups, users } from "./db/schema";
import { ADMINISTRATOR, accessOf, keysOf, type Access } from "./permissions";

const parsed = (keys: string | null | undefined) => JSON.parse(keys || "[]") as string[];

// What a user may do (permissions.ts): their own, with what every group of theirs gives. Empty: they can't sign in
export async function getUserPermissions(userId: number): Promise<string[]> {
  const [groups, own] = await Promise.all([
    db.select({ keys: permission_groups.permissions }).from(user_groups).innerJoin(permission_groups, eq(user_groups.groupId, permission_groups.id)).where(eq(user_groups.userId, userId)),
    db.select({ keys: user_access.permissions }).from(user_access).where(eq(user_access.userId, userId)),
  ]);
  return permissionsOf([...own, ...groups]);
}
// The same from rows already read. keys: as they are saved, NULL for none
export function permissionsOf(rows: { keys: string | null }[]): string[] {
  const keys = rows.flatMap(r => parsed(r.keys));
  return Object.keys(accessOf(keys)).length ? [...new Set(keys)] : [];
}

async function ownAccess(userIds: number[]): Promise<Map<number, Access>> {
  const rows = userIds.length ? await db.select().from(user_access).where(inArray(user_access.userId, userIds)) : [];
  return new Map(rows.map(r => [r.userId, accessOf(parsed(r.permissions))]));
}
export async function setUserAccess(userId: number, access: Access): Promise<void> {
  const permissions = JSON.stringify(keysOf(access));
  await db.insert(user_access).values({ userId, permissions }).onDuplicateKeyUpdate({ set: { permissions } });
}

export async function getGroupIdsByUser(userIds: number[]): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (userIds.length === 0) return map;
  const rows = await db.select({ userId: user_groups.userId, groupId: user_groups.groupId }).from(user_groups).where(inArray(user_groups.userId, userIds));
  for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r.groupId]);
  return map;
}

// The groups chosen here. Those of Entra ID stay as they are: who is in them is decided there
export async function setUserGroups(userId: number, groupIds: number[]): Promise<void> {
  const managed = (await db.select({ id: entra_groups.groupId }).from(entra_groups)).map(r => r.id);
  const wanted = [...new Set(groupIds)].filter(id => !managed.includes(id));
  // One that was removed meanwhile is left out; all or nothing, so a failure never leaves someone without their groups
  const chosen = wanted.length ? await db.select({ id: permission_groups.id }).from(permission_groups).where(inArray(permission_groups.id, wanted)) : [];
  await db.transaction(async tx => {
    await tx.delete(user_groups).where(and(eq(user_groups.userId, userId), managed.length ? notInArray(user_groups.groupId, managed) : undefined));
    if (chosen.length) await tx.insert(user_groups).values(chosen.map(g => ({ userId, groupId: g.id })));
  });
}

// Whether somebody would still be an administrator after a change of one user (their access or groups, turned off or
// removed) or one group (what it gives, or removed). Without anyone nobody could undo it.
export async function keepsAdministrator(change: { user: number; access?: Access; groupIds?: number[]; gone?: boolean } | { group: number; access?: Access }): Promise<boolean> {
  const [groups, members, own] = await Promise.all([
    db.select({ id: permission_groups.id, permissions: permission_groups.permissions, oid: entra_groups.oid }).from(permission_groups).leftJoin(entra_groups, eq(entra_groups.groupId, permission_groups.id)),
    db.select({ userId: user_groups.userId, groupId: user_groups.groupId }).from(user_groups).innerJoin(users, eq(users.id, user_groups.userId)).where(eq(users.disabled, false)),
    db.select({ userId: user_access.userId, permissions: user_access.permissions }).from(user_access).innerJoin(users, eq(users.id, user_access.userId)).where(eq(users.disabled, false)),
  ]);
  const admin = new Set(groups.filter(g => ("group" in change && change.group === g.id ? keysOf(change.access ?? {}) : parsed(g.permissions)).includes(ADMINISTRATOR)).map(g => g.id));
  const alone = new Set(own.filter(o => parsed(o.permissions).includes(ADMINISTRATOR)).map(o => o.userId));
  const user = "user" in change ? change.user : 0;
  if (members.some(m => admin.has(m.groupId) && m.userId !== user) || [...alone].some(id => id !== user)) return true;
  if (!("user" in change) || change.gone) return false;
  if (change.access ? keysOf(change.access).includes(ADMINISTRATOR) : alone.has(user)) return true;
  const chosen = change.groupIds, now = members.filter(m => m.userId === user).map(m => m.groupId);
  const entra = new Set(groups.filter(g => g.oid).map(g => g.id));
  return (chosen ? [...now.filter(id => entra.has(id)), ...chosen.filter(id => !entra.has(id))] : now).some(id => admin.has(id));
}
export const LAST_ADMIN = "Nobody would be an administrator any more. Make someone else one first";

// Everything these groups give together
export async function accessOfGroups(groupIds: number[]): Promise<Access> {
  if (!groupIds.length) return {};
  return accessOf((await db.select({ keys: permission_groups.permissions }).from(permission_groups).where(inArray(permission_groups.id, groupIds))).flatMap(r => parsed(r.keys)));
}

export async function getGroupNames(groupIds: number[]): Promise<string[]> {
  if (groupIds.length === 0) return [];
  const rows = await db.select({ id: permission_groups.id, name: permission_groups.name }).from(permission_groups).where(inArray(permission_groups.id, groupIds));
  return rows.map(r => r.name).sort();
}

// Every group A to Z with what it gives, how many are in it, and whether it is an Entra ID group (Security → Groups)
export async function listGroups() {
  const rows = await db
    .select({
      id: permission_groups.id,
      name: permission_groups.name,
      description: permission_groups.description,
      permissions: permission_groups.permissions,
      userCount: count(user_groups.userId),
      oid: entra_groups.oid,
    })
    .from(permission_groups)
    .leftJoin(user_groups, eq(user_groups.groupId, permission_groups.id))
    .leftJoin(entra_groups, eq(entra_groups.groupId, permission_groups.id))
    .groupBy(permission_groups.id, entra_groups.oid)
    .orderBy(permission_groups.name)
    .limit(500);
  return withNumbers(rows).map(({ oid, permissions, ...r }) => ({ ...r, entra: !!oid, access: accessOf(parsed(permissions)) }));
}

// A user's number in the address of their page (numbers.ts), counted by the database as only a page of them is read
const PLACE = sql<number>`(SELECT COUNT(*) FROM webapp_users AS u WHERE u.id <= webapp_users.id)`.mapWith(Number);

// Users come in pages of USER_PAGE, A to Z by name; a search looks through every account (name, username, email or a
// group's name), not just the loaded ones
export const USER_PAGE = 200;

export async function listUsers({ q, offset = 0 }: { q?: string; offset?: number } = {}) {
  const term = q?.trim();
  const like = term ? `%${term.replace(/[\\%_]/g, m => "\\" + m)}%` : "";
  const inGroup = db.select({ id: user_groups.userId }).from(user_groups)
    .innerJoin(permission_groups, eq(permission_groups.id, user_groups.groupId)).where(sql`${permission_groups.name} LIKE ${like}`);
  const where = term ? or(sql`${users.displayName} LIKE ${like}`, sql`${users.username} LIKE ${like}`, sql`${users.email} LIKE ${like}`, inArray(users.id, inGroup)) : undefined;
  const [list, [{ total }]] = await Promise.all([
    db.select({ id: users.id, number: PLACE, email: users.email, username: users.username, displayName: users.displayName, source: users.source, disabled: users.disabled })
      .from(users).where(where)
      .orderBy(sql`COALESCE(NULLIF(${users.displayName}, ''), ${users.username}, ${users.email})`, users.id)
      .limit(USER_PAGE).offset(Math.max(0, offset)),
    db.select({ total: count() }).from(users).where(where),
  ]);
  const ids = list.map(u => u.id), [groupIds, own] = await Promise.all([getGroupIdsByUser(ids), ownAccess(ids)]);
  return { users: list.map(u => ({ ...u, groupIds: groupIds.get(u.id) ?? [], access: own.get(u.id) ?? {} })), total };
}

// One account with its groups and its own access
export async function getUserWithGroups(id: number) {
  const [u] = await db.select({ id: users.id, number: PLACE, email: users.email, username: users.username, displayName: users.displayName, source: users.source, disabled: users.disabled })
    .from(users).where(eq(users.id, id)).limit(1);
  if (!u) return null;
  const [groupIds, own] = await Promise.all([getGroupIdsByUser([u.id]), ownAccess([u.id])]);
  return { ...u, groupIds: groupIds.get(u.id) ?? [], access: own.get(u.id) ?? {} };
}
