import type { ModelTables } from "./orm.js";
import { plural, snake } from "./orm.js";
import type { DataSend, TableWrite } from "./types.js";

/*
 * Reads of data, for data_ownership rules whose tables, topics and buckets list their readers. Found the way writes are:
 * SQL that reads a table (SELECT ... FROM and JOIN, COPY ... TO), in .sql files and in the strings of the code; reads
 * through ORMs and query builders, resolved through the same model definitions; and the literals of calls that consume
 * from a topic or queue or read from a bucket. Only names a rule lists are judged, so everything else costs only the
 * reading. A name worked out at run time is not seen, and reads are never guessed: a read that cannot be told is no read.
 */

const MAX_PER_FILE = 300;
/** From the start of a line: whether it is a comment line. */
const COMMENT_START = /[ \t]*(?:\/\/|--|#|\*|\/\*)/y;

const IDENT = String.raw`(?:"[^"\n]{1,128}"|\x60[^\x60\n]{1,128}\x60|\[[^\]\n]{1,128}\]|[A-Za-z_][A-Za-z0-9_$]*)`;
const NAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,2}`;
/** SELECT, as a word of SQL: not a method, a property or part of a longer name. */
const SELECT = /(?<![\w$.])select\b(?!\(|\s*[:=])/gi;
/** A table a SELECT reads: after FROM or a JOIN. */
const SOURCE = new RegExp(String.raw`(?<![\w$.])(from|join)\s+(${NAME})`, "gi");
/** Words of SQL that end a FROM list's alias, so "from a where" has no alias called where. */
const CLAUSE = /^(?:where|join|on|group|order|limit|left|right|inner|outer|cross|full|natural|union|having|window|for|using|lateral|offset|fetch|returning|into|select|set|values)$/i;
/** The next table of a FROM list: an optional alias, a comma, and the name. */
const NEXT = new RegExp(String.raw`^\s*(?:(?:as\s+)?([A-Za-z_]\w*)\s*)?,\s*(${NAME})`, "i");
/** Words that are no table, though they may follow FROM in SQL or in prose. */
const NOT_TABLE = new Set(["select", "unnest", "generate_series", "lateral", "values", "dual", "the", "a", "an", "this", "that", "here", "there"]);
const COPY_TO = new RegExp(String.raw`(?<![\w$.])copy\s+(${NAME})\s*(?:\([^)]{0,2000}\))?\s*to\b`, "gi");

/**
 * The line of an index and whether that line is a comment, worked out once for a text: each lookup is a binary search,
 * so a file of one very long line, such as a bundle, costs what its length does and no more.
 */
function linesOf(text: string): { line: (index: number) => number; isComment: (index: number) => boolean } {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const comment = new Map<number, boolean>();
  const lineIndex = (index: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    line: (index) => lineIndex(index) + 1,
    isComment: (index) => {
      const l = lineIndex(index);
      let c = comment.get(l);
      if (c === undefined) {
        COMMENT_START.lastIndex = starts[l];
        c = COMMENT_START.test(text) && COMMENT_START.lastIndex <= index;
        comment.set(l, c);
      }
      return c;
    },
  };
}

/** A written table name, as the rules compare it: lower case, without quotes. */
function plainName(raw: string): string {
  return raw
    .split(/\s*\.\s*/)
    .map((p) => p.replace(/^["`[]|["`\]]$/g, ""))
    .join(".")
    .toLowerCase();
}

/** SQL functions whose arguments say FROM without naming a table: extract(year from t), trim(both ' ' from name). */
const FROM_IN_ARGS = /\b(?:extract|trim|substring|substr|overlay|position)\s*\([^()]*$/i;
/** The most SELECTs looked at in one file. */
const MAX_SELECTS = 20_000;

/**
 * The tables a file reads by the SQL in it. A SELECT reads the tables after FROM and JOIN up to the end of its statement:
 * a ";", a blank line, or 4,000 characters. A Python "from x import y" is no read, nor is FROM outside a SELECT, as in
 * DELETE FROM, which is a write.
 */
export function findTableReads(file: string, text: string): TableWrite[] {
  if (!/select|copy/i.test(text)) return [];
  const out: TableWrite[] = [];
  const seen = new Set<string>();
  const lines = linesOf(text);
  const add = (index: number, raw: string, op: string) => {
    const table = plainName(raw);
    if (!table || NOT_TABLE.has(table) || /^\d/.test(table) || out.length >= MAX_PER_FILE) return;
    const line = lines.line(index);
    const key = `${table}\0${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ file, line, table, op });
  };
  SELECT.lastIndex = 0;
  let covered = 0;
  let selects = 0;
  for (let m = SELECT.exec(text); m && out.length < MAX_PER_FILE && selects++ < MAX_SELECTS; m = SELECT.exec(text)) {
    if (lines.isComment(m.index)) continue;
    const from = Math.max(m.index + m[0].length, covered);
    const rest = text.slice(from, m.index + 4000);
    const end = rest.search(/;|\n\s*\n/);
    const statement = end < 0 ? rest : rest.slice(0, end);
    covered = from + statement.length;
    SOURCE.lastIndex = 0;
    for (let src = SOURCE.exec(statement); src; src = SOURCE.exec(statement)) {
      let after = statement.slice(src.index + src[0].length);
      // Python's "from orders import Order" is an import, not a read, and extract(year from created_at) names a column.
      if (/^\s+import\b/.test(after) || FROM_IN_ARGS.test(statement.slice(Math.max(0, src.index - 300), src.index))) continue;
      const at = from + src.index;
      add(at, src[2], src[1].toUpperCase());
      // The other tables of a FROM list: from a, b x, c as y.
      for (let more = NEXT.exec(after), n = 0; more && n < 20 && !(more[1] && CLAUSE.test(more[1])); more = NEXT.exec(after), n++) {
        add(at, more[2], "FROM");
        after = after.slice(more[0].length);
      }
    }
  }
  COPY_TO.lastIndex = 0;
  for (let m = COPY_TO.exec(text); m && out.length < MAX_PER_FILE; m = COPY_TO.exec(text)) if (!lines.isComment(m.index)) add(m.index, m[1], "COPY");
  return out;
}

/** The text after a call, up to the end of its statement: at most 400 characters, and never past a ";" or a blank line. */
function statementAfter(text: string, at: number): string {
  const rest = text.slice(at, at + 400);
  const end = rest.search(/;|\n\s*\n/);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The rest of a call chain: as statementAfter, and also ending at a line break unless the next line goes on with ".". */
function chainAfter(text: string, at: number): string {
  const rest = statementAfter(text, at);
  const end = rest.search(/\n(?![ \t]*\.)/);
  return end < 0 ? rest : rest.slice(0, end);
}

const LIT = String.raw`["'\x60]([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*){0,2})["'\x60]`;
/** Calls that write, which make a chain that also reads, such as knex("t").where(...).update(...), a write only. */
const WRITES = /\.\s*(?:insert|update|upsert|del|delete|truncate|increment|decrement|Create|CreateInBatches|Update|Updates|UpdateColumn|UpdateColumns|Delete|Save|save|remove|merge)\s*\(/;
const CHAIN_READ = /^(?:\s*\.\s*\w+\s*\((?:[^()]|\([^()]*\))*\))*?\s*\.\s*(select|first|pluck|where|whereIn|count|max|min|sum|avg|then|stream|Find|First|Take|Last|Scan|Pluck|Count|Rows|Row|Where)\s*\(/;

/**
 * The tables a file reads through an ORM or a query builder, resolved through `models` as findOrmWrites resolves writes.
 * A chain that writes is left to the writes, so a read is only counted where nothing is written.
 */
export function findOrmReads(file: string, text: string, models: ModelTables): TableWrite[] {
  const out: TableWrite[] = [];
  const isGo = file.endsWith(".go");
  const isPy = file.endsWith(".py");
  const lines = linesOf(text);
  const add = (index: number, table: string | undefined, op: string) => {
    if (!table || out.length >= MAX_PER_FILE || lines.isComment(index)) return;
    out.push({ file, line: lines.line(index), table: table.toLowerCase(), op });
  };
  const model = (name: string) => models.get(isGo ? `go:${name}` : name) ?? (isGo ? plural(snake(name)) : undefined);

  // Builders that name the table to read: Kysely's selectFrom, Supabase's from("t").select, Knex's table calls.
  for (const m of text.matchAll(new RegExp(String.raw`\b(selectFrom)\s*\(\s*${LIT}`, "g"))) add(m.index!, m[2], m[1]);
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$])(?:\w*(?:knex|Knex|db|Db|DB|trx|Trx)|tx|conn|connection|database|pg|mysql|sqlite|sql|qb|queryBuilder|table|Table|from|supabase)\s*\(\s*${LIT}\s*\)`, "g"))) {
    const rest = chainAfter(text, m.index! + m[0].length);
    if (WRITES.test(rest)) continue;
    const chain = CHAIN_READ.exec(rest);
    if (chain) add(m.index!, m[1], chain[1]);
  }

  if (!isGo && !isPy) {
    // Prisma: client.order.findMany(...), resolved through the schema's models.
    for (const m of text.matchAll(/\b\w+\s*\.\s*(\w+)\s*\.\s*(findMany|findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|count|aggregate|groupBy)\s*\(/g)) {
      add(m.index!, models.get(`prisma:${m[1]}`), `${m[1]}.${m[2]}`);
    }
    // Drizzle: db.select().from(orders), db.query.orders.findMany(); TypeORM's query builder: .from(Order, "o").
    for (const m of text.matchAll(/(?<!\bArray\s*)\.\s*(from|innerJoin|leftJoin|rightJoin|fullJoin)\s*\(\s*(\w+)\s*[,)]/g)) add(m.index!, models.get(m[2]), m[1]);
    for (const m of text.matchAll(/\.\s*query\s*\.\s*(\w+)\s*\.\s*(findMany|findFirst)\s*\(/g)) add(m.index!, models.get(m[1]), m[2]);
    // TypeORM repositories and the entity manager.
    const READ = "find|findOne|findBy|findOneBy|findOneOrFail|findOneByOrFail|findAndCount|findAndCountBy|count|countBy|exists|existsBy|sum|average|minimum|maximum";
    for (const m of text.matchAll(new RegExp(String.raw`getRepository\s*\(\s*(\w+)\s*\)\s*\.\s*(${READ})\s*\(`, "g"))) add(m.index!, models.get(m[1]), m[2]);
    for (const m of text.matchAll(new RegExp(String.raw`\b(?:manager|entityManager|em)\s*\.\s*(${READ})\s*\(\s*(\w+)\s*[,)]`, "g"))) add(m.index!, models.get(m[2]), m[1]);
    for (const r of text.matchAll(/\b(\w+)\s*[?!]?\s*:\s*Repository\s*<\s*(\w+)\s*>/g)) {
      const table = models.get(r[2]);
      if (!table) continue;
      for (const m of text.matchAll(new RegExp(String.raw`\b(?:this\s*\.\s*)?${r[1]}\s*\.\s*(${READ})\s*\(`, "g"))) add(m.index!, table, m[1]);
    }
  }

  if (isPy) {
    // SQLAlchemy: select(Order), session.get(Order, id), session.query(Order) without an update or delete after it.
    for (const m of text.matchAll(/(?<![\w.])select\s*\(\s*(\w+)\s*[,)]/g)) add(m.index!, models.get(m[1]), "select");
    for (const m of text.matchAll(/\.\s*get\s*\(\s*(\w+)\s*,/g)) add(m.index!, models.get(m[1]), "get");
    for (const m of text.matchAll(/\.\s*query\s*\(\s*(\w+)\s*\)([^\n;]{0,300})/g)) if (!/\.\s*(?:update|delete)\s*\(/.test(m[2])) add(m.index!, models.get(m[1]), "query");
    // Django: Order.objects.filter(...), .get(...), .all(), without a write in the same chain.
    for (const m of text.matchAll(/\b(\w+)\s*\.\s*objects\s*\.\s*(filter|get|all|exclude|values|values_list|count|exists|first|last|aggregate|annotate|in_bulk|iterator|order_by|select_related|prefetch_related|raw)\s*\(([^\n;]{0,300})/g)) {
      if (!/\.\s*(?:update|delete|bulk_update)\s*\(/.test(m[3])) add(m.index!, models.get(m[1]), `objects.${m[2]}`);
    }
  }

  if (isGo) {
    // GORM: db.First(&Order{}), db.Find(&[]Order{}), db.Model(&Order{}).Where(...).Count(&n).
    for (const m of text.matchAll(/\.\s*(First|Find|Take|Last|FirstOrInit)\s*\(\s*&\s*(?:\[\]\s*)?(?:\w+\.)?([A-Z]\w*)\s*\{/g)) add(m.index!, model(m[2]), m[1]);
    for (const m of text.matchAll(/\.\s*Model\s*\(\s*&\s*(?:\w+\.)?([A-Z]\w*)\s*\{\s*\}\s*\)([^\n;]{0,300})/g)) {
      const read = /\.\s*(Find|First|Take|Last|Count|Pluck|Scan|Rows|Row)\s*\(/.exec(m[2]);
      if (read && !/\.\s*(?:Update|Updates|UpdateColumn|UpdateColumns|Delete)\s*\(/.test(m[2])) add(m.index!, model(m[1]), read[1]);
    }
  }
  return out;
}

const LITERAL = /"((?:[^"\\\n]|\\.){1,300})"|'((?:[^'\\\n]|\\.){1,300})'|`([^`$\\\n]{1,300})`/g;
const TARGET = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,254}$/;

/** Calls that consume from a topic or queue: Kafka, Pub/Sub, SQS, RabbitMQ, NATS, Redis streams and channels. */
const CONSUME =
  /\b(subscribe|Subscribe|psubscribe|QueueSubscribe|SubscribeSync|ChanSubscribe|consume|basic_consume|receiveMessage|receive_message|ReceiveMessage|ReceiveMessageCommand|ReceiveMessageInput|xread|xreadgroup|XRead|XReadGroup|KafkaConsumer|NewReader|ReaderConfig|subscription|Subscription)\s*[({]/g;
/** Calls and requests that read from a bucket: S3 and GCS. */
const BUCKET_READ =
  /\b(GetObjectCommand|HeadObjectCommand|ListObjectsCommand|ListObjectsV2Command|GetObjectInput|HeadObjectInput|ListObjectsV2Input|GetObject|HeadObject|ListObjects|ListObjectsV2|getObject|headObject|listObjects|listObjectsV2|get_object|head_object|list_objects|list_objects_v2|download_file|download_fileobj|list_blobs)\s*[({]/g;
const BUCKET_HANDLE = /\b(?:bucket|Bucket|get_bucket)\s*\(((?:[^()]|\([^()]*\)){0,300})\)/g;
const READS_LATER = /\.\s*(?:download|download_to_filename|download_as_bytes|download_as_text|download_as_string|createReadStream|getFiles|getMetadata|exists|NewReader|list_blobs|blob|get_blob|Objects)\s*\(/;

function argumentsAt(text: string, open: number): string {
  const close = text[open] === "(" ? ")" : "}";
  let depth = 0;
  const end = Math.min(text.length, open + 600);
  for (let i = open; i < end; i++) {
    const c = text[i];
    if (c === text[open]) depth++;
    else if (c === close && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1, end);
}

/** The name a request object gives the bucket, topic or queue, such as { Bucket: "b", Key: "a.png" }. */
const NAMED = /\b(?:Bucket|bucket|Topic|topic|topics|Queue|queue|QueueUrl|queueUrl|QueueName|queue_name|Bucket_name|bucket_name|Stream|stream|subject)\s*[:=]\s*(?:\[\s*)?["'`]([^"'`\n]{1,300})["'`]/g;

function literals(args: string): string[] {
  const out: string[] = [];
  NAMED.lastIndex = 0;
  for (let m = NAMED.exec(args); m; m = NAMED.exec(args)) if (TARGET.test(m[1])) out.push(m[1]);
  if (out.length) return out;
  // Otherwise the literals of the arguments themselves, not those of calls, functions or objects passed to them.
  let depth = 0;
  let top = "";
  for (const c of args) {
    // A list of names, as in subscribe(["orders"]), is still the arguments themselves.
    if (c === "(" || c === "{") depth++;
    else if (c === ")" || c === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) top += c;
    else top += c === "\n" ? "\n" : " ";
  }
  LITERAL.lastIndex = 0;
  for (let m = LITERAL.exec(top); m; m = LITERAL.exec(top)) {
    const v = m[1] ?? m[2] ?? m[3];
    if (TARGET.test(v)) out.push(v);
  }
  return out;
}

/** The topics and queues a file consumes from and the buckets it reads, by the literals in the calls that do that. */
export function findReceives(file: string, text: string): DataSend[] {
  if (!/ubscri|onsume|eceive|xread|XRead|Reader|Object|object|download|blob|bucket|Bucket/.test(text)) return [];
  const out: DataSend[] = [];
  const seen = new Set<string>();
  const lines = linesOf(text);
  const add = (index: number, kind: DataSend["kind"], names: string[], via: string) => {
    if (out.length >= MAX_PER_FILE || lines.isComment(index)) return;
    let line: number | undefined;
    for (const target of names) {
      const key = `${kind}\0${target}\0${index}`;
      if (seen.has(key) || out.length >= MAX_PER_FILE) continue;
      seen.add(key);
      line ??= lines.line(index);
      out.push({ file, line, kind, target, via });
    }
  };
  for (const [re, kind] of [
    [CONSUME, "topic"],
    [BUCKET_READ, "bucket"],
  ] as const) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) add(m.index, kind, literals(argumentsAt(text, m.index + m[0].length - 1)), m[1]);
  }
  BUCKET_HANDLE.lastIndex = 0;
  for (let m = BUCKET_HANDLE.exec(text); m; m = BUCKET_HANDLE.exec(text)) {
    const tail = statementAfter(text, m.index + m[0].length);
    const did = READS_LATER.exec(tail);
    if (did) add(m.index, "bucket", literals(m[1]), `bucket(…)${did[0].replace(/\s+/g, "").replace(/\($/, "")}`);
  }
  return out;
}
