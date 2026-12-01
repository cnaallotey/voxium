import type { DataSend } from "./types.js";

/*
 * Where code publishes to a topic or queue, or writes to a bucket: the string literals in the arguments of a call that
 * does that, such as producer.send({ topic: "orders.created" }), pubsub.topic("orders").publish(...),
 * new PublishCommand({ TopicArn }), s3.send(new PutObjectCommand({ Bucket: "receipts" })) or
 * storage.bucket("receipts").upload(...). Every literal is kept as a name it may write to; the rules then judge only the
 * names a map lists, so the many other literals cost nothing. A name worked out at run time is not seen.
 */

const MAX_PER_FILE = 300;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,254}$/;
const LITERAL = /"((?:[^"\\\n]|\\.){1,300})"|'((?:[^'\\\n]|\\.){1,300})'|`([^`$\\\n]{1,300})`/g;

/** Calls and messages that publish, by library: Kafka, Pub/Sub, SNS, SQS, RabbitMQ, NATS, Redis streams and channels. */
const PUBLISH =
  /\b(publish|publishMessage|publishJSON|produce|send|sendBatch|send_and_wait|sendMessage|send_message|send_messages|sendToQueue|basic_publish|xadd|XAdd|Publish|PublishMsg|PublishAsync|Produce|SendMessage|SendMessageBatch|ProducerMessage|Writer|PublishInput|PublishCommand|PublishBatchCommand|SendMessageInput|SendMessageCommand|SendMessageBatchCommand)\s*[({]/g;
/** Calls and requests that write to a bucket: S3 and GCS. */
const BUCKET_WRITE =
  /\b(PutObjectCommand|DeleteObjectCommand|DeleteObjectsCommand|CopyObjectCommand|CreateMultipartUploadCommand|PutObjectInput|DeleteObjectInput|CopyObjectInput|PutObject|DeleteObject|DeleteObjects|CopyObject|putObject|deleteObject|deleteObjects|copyObject|put_object|delete_object|delete_objects|copy_object|upload_file|upload_fileobj|Upload)\s*[({]/g;
/** A topic or bucket handle chained to what publishes to it or writes to it: topic("x").publish(...), bucket("x").upload(...). */
const TOPIC_HANDLE = /\b(?:topic|Topic|topic_path|TopicPath)\s*\(((?:[^()]|\([^()]*\)){0,300})\)/g;
const BUCKET_HANDLE = /\b(?:bucket|Bucket|get_bucket)\s*\(((?:[^()]|\([^()]*\)){0,300})\)/g;
const PUBLISHES_LATER = /\.\s*(?:publish|publishMessage|publishJSON|Publish)\s*\(/;
const WRITES_LATER = /\.\s*(?:upload|upload_from_string|upload_from_filename|upload_from_file|save|createWriteStream|NewWriter|delete|Delete|deleteFiles|copy|move|rename)\s*\(/;
const COMMENT_LINE = /^\s*(?:\/\/|--|#|\*|\/\*)/;

/** The arguments of a call or a message, from its opening bracket: up to 600 characters, to the bracket that closes it. */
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

function literals(args: string): string[] {
  const out: string[] = [];
  LITERAL.lastIndex = 0;
  for (let m = LITERAL.exec(args); m; m = LITERAL.exec(args)) {
    const v = m[1] ?? m[2] ?? m[3];
    if (NAME.test(v)) out.push(v);
  }
  return out;
}

const lineAt = (text: string, index: number) => {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) n++;
  return n;
};

/** The topics a file may publish to and the buckets it may write to, by the literals in the calls that do that. */
export function findSends(file: string, text: string): DataSend[] {
  if (!/publish|produce|send|Send|Publish|Produce|xadd|XAdd|Writer|Object|object|upload|Upload|bucket|Bucket/.test(text)) return [];
  const out: DataSend[] = [];
  const seen = new Set<string>();
  const add = (index: number, kind: DataSend["kind"], names: string[], via: string) => {
    const start = text.lastIndexOf("\n", index - 1) + 1;
    if (COMMENT_LINE.test(text.slice(start, index))) return;
    let line: number | undefined;
    for (const target of names) {
      const key = `${kind}\0${target}\0${index}`;
      if (seen.has(key) || out.length >= MAX_PER_FILE) continue;
      seen.add(key);
      line ??= lineAt(text, index);
      out.push({ file, line, kind, target, via });
    }
  };
  for (const [re, kind] of [
    [PUBLISH, "topic"],
    [BUCKET_WRITE, "bucket"],
  ] as const) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const args = argumentsAt(text, m.index + m[0].length - 1);
      // s3.send(new PutObjectCommand(...)) writes to a bucket, which the command itself says.
      if (kind === "topic" && m[1] === "send" && /\b\w+(?:Object|Objects|Upload)Command\b/.test(args)) continue;
      add(m.index, kind, literals(args), m[1]);
    }
  }
  for (const [re, later, kind] of [
    [TOPIC_HANDLE, PUBLISHES_LATER, "topic"],
    [BUCKET_HANDLE, WRITES_LATER, "bucket"],
  ] as const) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      // The handle, then what is done with it in the same statement: no ";" and no blank line between.
      const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 400);
      const cut = rest.search(/;|\n\s*\n/);
      const tail = cut < 0 ? rest : rest.slice(0, cut);
      const did = later.exec(tail);
      if (did) add(m.index, kind, literals(m[1]), `${kind}(…)${did[0].replace(/\s+/g, "").replace(/\($/, "")}`);
    }
  }
  return out;
}

/** Whether a literal names a topic or bucket: the name itself, or an ARN or URL that ends with it. */
export function sameTarget(listed: string, literal: string): boolean {
  const a = listed.toLowerCase();
  const b = literal.toLowerCase();
  return b === a || b.endsWith(`:${a}`) || b.endsWith(`/${a}`);
}
