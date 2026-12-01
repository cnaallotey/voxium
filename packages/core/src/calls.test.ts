import { describe, expect, it } from "vitest";
import { findManifestRefs, findServiceRefs, isManifestPath, refNames } from "./calls.js";
import { describeRuleChanges } from "./changes.js";
import { checkArchitecture } from "./check.js";
import { renderAgentRules } from "./generate.js";
import { buildGraphFromFiles } from "./graph.js";
import { buildSnapshot } from "./snapshot.js";
import { validateArchitecture } from "./schema.js";
import { applySystemMap, systemSlice, type SystemMapVersion } from "./system.js";
import { checkServiceCall } from "./tools.js";
import type { Architecture } from "./types.js";

const show = (refs: Array<{ line: number; kind: string; name: string; from?: string }>) => refs.map((r) => `${r.line} ${r.kind} ${r.name}${r.from ? ` (${r.from})` : ""}`);

describe("finding references to services", () => {
  it("reads internal URLs, addresses and service variables in code, and leaves public hosts alone", () => {
    const text = [
      'const a = await fetch("http://billing:8080/invoices");',
      'const conn = grpc.Dial("users-service:50051");',
      'const b = "https://ledger.payments.svc.cluster.local/api";',
      "const c = process.env.BILLING_SERVICE_URL;",
      'const d = os.Getenv("NOTIFY_GRPC_ADDR");',
      'const e = "https://api.stripe.com/v1";',
      'const f = "http://localhost:3000";',
      "const g = process.env.NODE_ENV;",
      '// fetch("http://admin:80")',
      "url = os.environ.get('SEARCH_URL')",
    ].join("\n");
    expect(show(findServiceRefs("src/a.ts", text))).toEqual([
      "1 url billing",
      "3 url ledger.payments.svc.cluster.local",
      "2 address users-service",
      "4 env BILLING_SERVICE_URL",
      "10 env SEARCH_URL",
      "5 env NOTIFY_GRPC_ADDR",
    ]);
    expect(refNames({ kind: "env", name: "NEXT_PUBLIC_BILLING_API_URL" })).toEqual(["billing-api", "billing"]);
    expect(refNames({ kind: "address", name: "users-service" })).toEqual(["users-service", "users"]);
    expect(refNames({ kind: "url", name: "ledger.payments.svc.cluster.local" })).toEqual(["ledger"]);
    expect(refNames({ kind: "env", name: "DATABASE_PASSWORD" })).toEqual([]);
  });

  it("reads docker-compose and Kubernetes manifests, by the service or workload each entry belongs to", () => {
    expect(["docker-compose.yml", "deploy/compose.prod.yaml", "k8s/web.yaml", "charts/web/templates/deploy.yaml"].every(isManifestPath)).toBe(true);
    expect(["config.yaml", ".github/workflows/deploy.yml", "node_modules/k8s/x.yaml"].some(isManifestPath)).toBe(false);
    const compose = [
      "services:",
      "  web:",
      "    depends_on: [billing, db]",
      "    environment:",
      "      USERS_URL: http://users:8080",
      "  billing:",
      "    environment:",
      "      - LEDGER_GRPC_ADDR=ledger:50051",
    ].join("\n");
    expect(show(findManifestRefs("docker-compose.yml", compose))).toEqual([
      "3 depends billing (web)",
      "3 depends db (web)",
      "5 env USERS_URL (web)",
      "5 url users (web)",
      "8 env LEDGER_GRPC_ADDR (billing)",
      "8 address ledger (billing)",
    ]);
    const k8s = [
      "apiVersion: apps/v1",
      "kind: Deployment",
      "metadata:",
      "  name: web",
      "spec:",
      "  template:",
      "    spec:",
      "      containers:",
      "        - name: web",
      "          env:",
      "            - name: BILLING_URL",
      "              value: http://billing.payments.svc:8080",
    ].join("\n");
    expect(show(findManifestRefs("k8s/web.yaml", k8s))).toEqual(["11 env BILLING_URL (web)", "12 url billing.payments.svc (web)"]);
    // A Helm template is no YAML until it is rendered: it is read as text.
    const helm = "env:\n  - name: BILLING_URL\n    value: {{ .Values.billing | quote }}\n  - value: http://users:80\n{{- if .Values.x }}\n";
    expect(show(findManifestRefs("charts/web/templates/d.yaml", helm)).sort()).toEqual(["2 env BILLING_URL", "4 url users"]);
  });
});

describe("the SYS-URLS rule", () => {
  const MAP: SystemMapVersion = {
    version: 3,
    services: [
      { name: "web", repo: "acme/web" },
      { name: "billing", repo: "acme/billing" },
      { name: "users", repo: "acme/users" },
      { name: "ledger", repo: "acme/billing", paths: ["services/ledger/**"] },
    ],
    contracts: [
      { path: "api.yaml", service: "billing", consumers: [{ service: "web", channel: "http" }] },
      { path: "users.yaml", service: "users", consumers: [{ service: "web", channel: "http" }, { service: "billing", channel: "http" }] },
    ],
  };
  const arch: Architecture = { version: 1, modules: { app: { paths: ["**"] } }, layers: ["app"], rules: [], exceptions: [] };

  it("is given to each repository with the services it uses, and none when it uses them all", () => {
    const rule = systemSlice(MAP, "acme/web").rules.find((r) => r.id === "SYS-URLS")!;
    expect(rule).toMatchObject({ type: "service_calls", services: [{ name: "web" }], uses: [{ from: "web", to: "billing" }, { from: "web", to: "users" }], known: ["web", "billing", "users", "ledger"] });
    expect(rule.description).toBe("web reaches other services by URL, address, environment variable or manifest link only where the system map lists it as using them: billing, users.");
    const all: SystemMapVersion = { ...MAP, services: MAP.services.slice(0, 2), contracts: MAP.contracts.slice(0, 1) };
    expect(systemSlice(all, "acme/web").rules.some((r) => r.id === "SYS-URLS")).toBe(false);
    expect(validateArchitecture(applySystemMap(arch, MAP, "acme/web", "acme").arch).errors).toEqual([]);
  });

  it("fails a call by URL, variable or link to a service the map does not list as used", () => {
    const a = applySystemMap(arch, MAP, "acme/web", "acme").arch;
    const files = {
      "src/pay.ts": 'export const pay = () => fetch("http://billing:8080/pay");\n',
      "src/ledger.ts": "export const l = process.env.LEDGER_URL;\n",
      "src/users.test.ts": 'fetch("http://ledger:80");\n',
      "docker-compose.yml": "services:\n  web:\n    depends_on: [users, ledger]\n  ledger:\n    image: x\n",
    };
    const result = checkArchitecture(a, buildGraphFromFiles(files));
    const found = result.violations.filter((v) => v.ruleId === "SYS-URLS");
    expect(found.map((v) => v.id)).toEqual(["SYS-URLS:src/ledger.ts->ledger", "SYS-URLS:docker-compose.yml#web->ledger"]);
    expect(found[0].message).toBe("src/ledger.ts calls the ledger service through the variable LEDGER_URL, which web does not use in the system map.");
    expect(found[1].message).toBe("docker-compose.yml (web) calls the ledger service through a link to ledger, which web does not use in the system map.");
    // The diagram counts both as calls from web to ledger.
    const snap = buildSnapshot(a, buildGraphFromFiles(files), result, new Date("2026-12-01"));
    expect(snap.serviceCalls).toEqual([{ from: "web", to: "ledger", count: 2, known: 0 }]);
  });

  it("judges each service of a repository by its own folders", () => {
    const a = applySystemMap(arch, MAP, "acme/billing", "acme").arch;
    const files = {
      "services/ledger/sync.ts": 'export const s = fetch("http://users:80/me");\n',
      "src/charge.ts": 'export const c = fetch("http://users:80/me");\n',
    };
    const found = checkArchitecture(a, buildGraphFromFiles(files)).violations.filter((v) => v.ruleId === "SYS-URLS");
    expect(found.map((v) => v.id)).toEqual(["SYS-URLS:services/ledger/sync.ts->users"]);
  });

  it("answers check_service_call for URLs and variables, tells agents, and says what a new version allows", () => {
    const a = applySystemMap(arch, MAP, "acme/web", "acme").arch;
    const ctx = { arch: a, files: {} } as never;
    expect(checkServiceCall(ctx, "src/a.ts", "http://ledger:8080/x")).toMatchObject({ allowed: false, to: "ledger", rule: "SYS-URLS" });
    expect(checkServiceCall(ctx, "src/a.ts", "BILLING_SERVICE_URL")).toMatchObject({ allowed: true, to: "billing" });
    expect(checkServiceCall(ctx, "src/a.ts", "users-service:50051")).toMatchObject({ allowed: true, to: "users" });
    expect(renderAgentRules(a)).toMatch(/Calls by URL, address or config \(SYS-URLS\)/);
    const next = { ...MAP, version: 4, contracts: [...MAP.contracts, { path: "ledger.yaml", service: "ledger", consumers: [{ service: "web", channel: "http" as const }] }] };
    const after = applySystemMap(a, next, "acme/web", "acme").arch;
    const ARCH = "voxium/architecture.json";
    const lines = describeRuleChanges({ [ARCH]: JSON.stringify(a) }, { [ARCH]: JSON.stringify(after) }, [ARCH]).join("\n");
    expect(after.rules.some((r) => r.id === "SYS-URLS")).toBe(false);
    expect(lines).toMatch(/Removes rule SYS-URLS|no longer has the rule SYS-URLS|SYS-URLS/);
  });
});
