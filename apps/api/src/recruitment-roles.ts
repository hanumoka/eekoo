import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { roleNameSchema, type ManagedRole, type RecruitmentRole, type RoleChoice } from "@zm/platform-contracts";
import { ensure } from "./common.js";
import { audit, one } from "./db.js";

export async function activeRoles(db: PoolClient) {
  return (await db.query<RecruitmentRole>("SELECT id,name FROM recruitment_roles WHERE active ORDER BY name,id")).rows;
}

export async function allRoles(db: PoolClient) {
  return (await db.query<ManagedRole>("SELECT id,name,active,revision FROM recruitment_roles ORDER BY name,id")).rows;
}

const create = z.object({ name: roleNameSchema }).strict();
const update = create.extend({ active: z.boolean(), revision: z.number().int().positive() });

export async function manageRole(db: PoolClient, userId: string, body: unknown, id?: string) {
  const input = id ? update.parse(body) : undefined;
  const { name } = input ?? create.parse(body);
  const duplicate = await one(db, "SELECT id FROM recruitment_roles WHERE lower(name)=lower($1) AND id IS DISTINCT FROM $2",
    [name, id ?? null]);
  ensure(!duplicate, 409, "ROLE_EXISTS", "이미 있는 역할입니다. 사용을 중지한 역할도 확인해 주세요.");
  if (input) {
    const saved = await one<ManagedRole>(db, `UPDATE recruitment_roles SET name=$2,active=$3,revision=revision+1
      WHERE id=$1 AND revision=$4 RETURNING id,name,active,revision`, [id, input.name, input.active, input.revision]);
    ensure(saved, 409, "REVISION_CONFLICT");
    await audit(db, userId, "recruitment.role.updated", saved.id, { active: saved.active, revision: saved.revision });
    return saved;
  }
  const role = { id: randomUUID(), name, active: true, revision: 1 };
  await db.query("INSERT INTO recruitment_roles(id,name) VALUES($1,$2)", [role.id, role.name]);
  await audit(db, userId, "recruitment.role.created", role.id);
  return role;
}

// Managers can remove paused roles already on this post, but cannot add paused roles.
export async function editorRoles(db: PoolClient, projectId: string) {
  const { rows } = await db.query<RoleChoice & { selected: boolean }>(
    `SELECT r.id,r.name,r.active,l.role_id IS NOT NULL AS selected FROM recruitment_roles r
     LEFT JOIN project_recruitment_roles l ON r.id=l.role_id AND l.project_id=$1
     WHERE r.active OR l.role_id IS NOT NULL ORDER BY r.name,r.id`, [projectId]);
  return {
    roleChoices: rows.map(({ id, name, active }) => ({ id, name, active })),
    roleIds: rows.filter(r => r.selected).map(r => r.id),
  };
}

export async function setRoles(db: PoolClient, projectId: string, ids: string[]) {
  const valid = new Set((await editorRoles(db, projectId)).roleChoices.map(role => role.id));
  ensure(ids.every(id => valid.has(id)), 409, "ROLE_UNAVAILABLE", "선택할 수 없는 역할이 있습니다. 목록을 다시 확인해 주세요.");
  await db.query("DELETE FROM project_recruitment_roles WHERE project_id=$1", [projectId]);
  await db.query("INSERT INTO project_recruitment_roles(project_id,role_id) SELECT $1,unnest($2::uuid[])", [projectId, ids]);
}

const selectedRoles = `FROM project_recruitment_roles l JOIN recruitment_roles r ON r.id=l.role_id
  WHERE l.project_id=p.id AND r.active`;
export const roleFields = `,COALESCE((SELECT json_agg(json_build_object('id',r.id,'name',r.name) ORDER BY r.name,r.id)
  ${selectedRoles}), '[]'::json) AS roles`;
export const roleFilter = `AND ($3::uuid IS NULL OR EXISTS (SELECT 1 ${selectedRoles} AND r.id=$3))`;
