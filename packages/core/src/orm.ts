import type { TableWrite } from "./types.js";

/*
 * Writes to tables through ORMs and query builders. A model or table object stands for a table its definition names:
 * Prisma models (with @@map), Drizzle tables, TypeORM entities, SQLAlchemy models and tables, Django models and GORM
 * structs. Query builders that take the table's name as a string (Knex, Kysely, Supabase, GORM's Table) need no
 * definition. Only what resolves to a table is kept; the rules then judge the tables a map lists.
 */

/** Model or table object names, as the code uses them, to the table each stands for. */
export type ModelTables = Map<string, string>;

const MAX_PER_FILE = 200;
const LIT = String.raw`["'\x60]([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*){0,2})["'\x60]`;

export function isPrismaPath(p: string): boolean {
  return /\.prisma$/i.test(p) && !p.split("/").some((s) => s === "node_modules" || s === ".git");
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** OrderItem to order_item. */
export const snake = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
/** The plural GORM gives a table by default: order to orders, category to categories, box to boxes. */
export function plural(s: string): string {
  if (/[^aeiou]y$/.test(s)) return `${s.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/.test(s)) return `${s}es`;
  return `${s}s`;
}

/** The body of a Python class: up to the next line that starts at the left margin. */
function pyBody(text: string, from: number): string {
  const rest = text.slice(from, from + 20_000);
  const end = rest.search(/\n(?=\S)/);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The Django app a models file belongs to: shop/models.py and shop/models/order.py are in shop. */
function djangoApp(file: string): string | null {
  const parts = file.split("/");
  const i = parts.lastIndexOf("models");
  if (parts[parts.length - 1] === "models.py") return parts.length >= 2 ? parts[parts.length - 2] : null;
  return i >= 1 && i === parts.length - 2 ? parts[i - 1] : null;
}

/** What the definitions in every file say each model or table object stands for. */
export function modelTables(files: Record<string, string>): ModelTables {
  const out: ModelTables = new Map();
  const set = (name: string, table: string) => {
    if (!out.has(name)) out.set(name, table.toLowerCase());
  };
  for (const [file, text] of Object.entries(files)) {
    if (isPrismaPath(file)) {
      for (const m of text.matchAll(/^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)) {
        const mapped = /@@map\(\s*(?:name\s*:\s*)?"([^"]+)"/.exec(m[2])?.[1];
        set(`prisma:${lowerFirst(m[1])}`, mapped ?? m[1]);
      }
      continue;
    }
    if (/\.(?:[cm]?[jt]sx?|vue)$/.test(file)) {
      for (const m of text.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*(?:\w+\.)?(?:pg|mysql|sqlite|singlestore)Table\s*(?:<[^>]*>)?\(\s*["'`]([^"'`]+)["'`]/g)) set(m[1], m[2]);
      for (const m of text.matchAll(/@Entity\(\s*(?:["'`]([^"'`]+)["'`]|\{[^}]*?\bname\s*:\s*["'`]([^"'`]+)["'`][^}]*\})?\s*\)\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+(\w+)/g)) {
        set(m[3], m[1] ?? m[2] ?? snake(m[3]));
      }
    } else if (file.endsWith(".py")) {
      for (const m of text.matchAll(/^(\w+)\s*=\s*(?:\w+\.)?Table\(\s*["']([^"']+)["']/gm)) set(m[1], m[2]);
      for (const m of text.matchAll(/^class\s+(\w+)\s*\(([^)]*)\)\s*:/gm)) {
        const body = pyBody(text, m.index! + m[0].length);
        const named = /^\s+__tablename__\s*=\s*["']([^"']+)["']/m.exec(body)?.[1];
        if (named) {
          set(m[1], named);
          continue;
        }
        if (/\bmodels\.Model\b/.test(m[2])) {
          const table = /^\s+db_table\s*=\s*["']([^"']+)["']/m.exec(body)?.[1];
          const app = djangoApp(file);
          if (table) set(m[1], table);
          else if (app && !/^\s+abstract\s*=\s*True/m.test(body)) set(m[1], `${app}_${m[1].toLowerCase()}`);
        }
      }
    } else if (file.endsWith(".go")) {
      for (const m of text.matchAll(/func\s*\(\s*(?:\w+\s+)?\*?(\w+)\s*\)\s*TableName\s*\(\s*\)\s*string\s*\{\s*return\s+"([^"]+)"/g)) set(`go:${m[1]}`, m[2]);
    }
  }
  return out;
}

const lineAt = (text: string, index: number) => {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) n++;
  return n;
};

/** The text after a call, up to the end of its statement: at most 400 characters, and never past a ";" or a blank line. */
function statementAfter(text: string, at: number): string {
  const rest = text.slice(at, at + 400);
  const end = rest.search(/;|\n\s*\n/);
  return end < 0 ? rest : rest.slice(0, end);
}

const CHAIN_WRITE = /^(?:\s*\.\s*\w+\s*\((?:[^()]|\([^()]*\))*\))*?\s*\.\s*(insert|update|upsert|del|delete|truncate|increment|decrement|Create|CreateInBatches|Update|Updates|UpdateColumn|UpdateColumns|Delete|Save)\s*\(/;
const COMMENT_LINE = /^\s*(?:\/\/|--|#|\*|\/\*)/;

/**
 * The tables a file writes through an ORM or a query builder, resolved through `models`. A model the definitions do not
 * name is left out, except a GORM struct, which has the table GORM gives it by default.
 */
export function findOrmWrites(file: string, text: string, models: ModelTables): TableWrite[] {
  const out: TableWrite[] = [];
  const isGo = file.endsWith(".go");
  const isPy = file.endsWith(".py");
  const add = (index: number, table: string | undefined, op: string) => {
    if (!table || out.length >= MAX_PER_FILE) return;
    const start = text.lastIndexOf("\n", index - 1) + 1;
    if (COMMENT_LINE.test(text.slice(start, index))) return;
    out.push({ file, line: lineAt(text, index), table: table.toLowerCase(), op });
  };
  const model = (name: string) => models.get(isGo ? `go:${name}` : name) ?? (isGo ? plural(snake(name)) : undefined);

  // Builders that name the table: Kysely, Knex's schema, and calls whose only argument is the name, chained to a write.
  for (const m of text.matchAll(new RegExp(String.raw`\b(insertInto|replaceInto|updateTable|deleteFrom|mergeInto|createTable|alterTable|dropTable|dropTableIfExists|renameTable|into)\s*\(\s*${LIT}`, "g"))) {
    add(m.index!, m[2], m[1]);
  }
  for (const m of text.matchAll(new RegExp(String.raw`\(\s*${LIT}\s*\)`, "g"))) {
    const chain = CHAIN_WRITE.exec(statementAfter(text, m.index! + m[0].length));
    if (chain) add(m.index!, m[1], chain[1]);
  }

  if (!isGo && !isPy) {
    // Prisma: client.order.create(...), resolved through the schema's models.
    for (const m of text.matchAll(/\b\w+\s*\.\s*(\w+)\s*\.\s*(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\s*\(/g)) {
      const table = models.get(`prisma:${m[1]}`);
      if (table) add(m.index!, table, `${m[1]}.${m[2]}`);
    }
    // Drizzle and TypeORM's query builder: .insert(orders), .update(Order), .delete(orders), .into(Order), .delete().from(Order).
    for (const m of text.matchAll(/\.\s*(insert|update|delete|into)\s*\(\s*(\w+)\s*\)/g)) add(m.index!, models.get(m[2]), m[1]);
    for (const m of text.matchAll(/\.\s*delete\s*\(\s*\)\s*\.\s*from\s*\(\s*(\w+)\s*\)/g)) add(m.index!, models.get(m[1]), "delete");
    // TypeORM repositories and the entity manager.
    const WRITE = "save|insert|update|upsert|delete|remove|softDelete|softRemove|clear|increment|decrement";
    for (const m of text.matchAll(new RegExp(String.raw`getRepository\s*\(\s*(\w+)\s*\)\s*\.\s*(${WRITE})\s*\(`, "g"))) add(m.index!, models.get(m[1]), m[2]);
    for (const m of text.matchAll(new RegExp(String.raw`\b(?:manager|entityManager|em)\s*\.\s*(${WRITE})\s*\(\s*(\w+)\s*,`, "g"))) add(m.index!, models.get(m[2]), m[1]);
    for (const r of text.matchAll(/\b(\w+)\s*[?!]?\s*:\s*Repository\s*<\s*(\w+)\s*>/g)) {
      const table = models.get(r[2]);
      if (!table) continue;
      for (const m of text.matchAll(new RegExp(String.raw`\b(?:this\s*\.\s*)?${r[1]}\s*\.\s*(${WRITE})\s*\(`, "g"))) add(m.index!, table, m[1]);
    }
  }

  if (isPy) {
    // SQLAlchemy: insert(Order), update(orders), delete(Order), session.add(Order(...)), query(Order)...delete().
    for (const m of text.matchAll(/(?<![\w.])(insert|update|delete)\s*\(\s*(\w+)\s*\)/g)) add(m.index!, models.get(m[2]), m[1]);
    for (const m of text.matchAll(/\.\s*(add|merge|bulk_insert_mappings|bulk_update_mappings)\s*\(\s*(\w+)\s*[(,]/g)) add(m.index!, models.get(m[2]), m[1]);
    for (const m of text.matchAll(/\.\s*query\s*\(\s*(\w+)\s*\)[^\n;]{0,300}?\.\s*(update|delete)\s*\(/g)) add(m.index!, models.get(m[1]), m[2]);
    // Django: Order.objects.create(...), Order.objects.filter(...).update(...).
    for (const m of text.matchAll(/\b(\w+)\s*\.\s*objects\s*\.(?:[^\n;]{0,300}?\.)?\s*(create|bulk_create|update|bulk_update|update_or_create|get_or_create|delete)\s*\(/g)) {
      add(m.index!, models.get(m[1]), `objects.${m[2]}`);
    }
  }

  if (isGo) {
    // GORM: db.Create(&Order{...}), db.Delete(&Order{}, id), db.Model(&Order{}).Update(...).
    for (const m of text.matchAll(/\.\s*(Create|CreateInBatches|Save|Delete|FirstOrCreate)\s*\(\s*&\s*(?:\[\]\s*)?(?:\w+\.)?([A-Z]\w*)\s*\{/g)) add(m.index!, model(m[2]), m[1]);
    for (const m of text.matchAll(/\.\s*Model\s*\(\s*&\s*(?:\w+\.)?([A-Z]\w*)\s*\{\s*\}\s*\)[^\n;]{0,300}?\.\s*(Update|Updates|UpdateColumn|UpdateColumns|Delete)\s*\(/g)) {
      add(m.index!, model(m[1]), m[2]);
    }
  }
  return out;
}
