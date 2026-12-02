import { describe, expect, it } from "vitest";
import { applyTemplate, buildGraphFromFiles, checkArchitecture, detectFrameworks, failing, inferArchitecture } from "./index.js";

const APP: Record<string, string> = {
  "src/app/App.tsx": 'import { OrdersPage } from "../pages/OrdersPage";\nexport const App = () => <OrdersPage />;\n',
  "src/pages/OrdersPage.tsx": 'import { OrderList } from "../features/orders/OrderList";\nexport const OrdersPage = () => <OrderList />;\n',
  "src/features/orders/OrderList.tsx": 'import { Button } from "../../components/Button";\nimport { useOrders } from "../../hooks/useOrders";\nexport const OrderList = () => <Button />;\n',
  "src/components/Button.tsx": "export const Button = () => <button />;\n",
  "src/hooks/useOrders.ts": 'import { fetchOrders } from "../services/api";\nexport const useOrders = () => fetchOrders();\n',
  "src/services/api.ts": 'import { money } from "../lib/money";\nexport const fetchOrders = () => fetch("/api").then(money);\n',
  "src/lib/money.ts": "export const money = (x: unknown) => x;\n",
};

describe("the React template", () => {
  it("gives a React app its modules top to bottom, and keeps React out of lib", () => {
    const arch = applyTemplate("react", Object.keys(APP));
    expect(arch.layers).toEqual(["app", "pages", "features", "components", "hooks", "services", "lib"]);
    expect(arch.modules.features.paths).toEqual(["src/features/**"]);
    expect(failing(checkArchitecture(arch, buildGraphFromFiles(APP)))).toEqual([]);
    const withReact = { ...APP, "src/lib/format.ts": 'import { useMemo } from "react";\nexport const f = useMemo;\n' };
    expect(failing(checkArchitecture(arch, buildGraphFromFiles(withReact))).map((v) => v.ruleId)).toEqual(["LIB_NO_REACT"]);
  });

  it("is offered for React, Vite and Expo apps, and not over Next.js", () => {
    const pkg = (deps: object) => JSON.stringify({ dependencies: deps });
    expect(detectFrameworks(pkg({ react: "18", vite: "5" }))).toEqual(["vite", "react"]);
    const graph = buildGraphFromFiles(APP);
    expect(inferArchitecture(graph, { packageJson: pkg({ react: "18", vite: "5" }) }).notes).toContain("package.json uses vite, react. A template fits it: react.");
    expect(inferArchitecture(graph, { packageJson: pkg({ expo: "50", "react-native": "0.74" }) }).notes).toContain("package.json uses react. A template fits it: react.");
    expect(inferArchitecture(graph, { packageJson: pkg({ next: "14", react: "18" }) }).notes).toContain("package.json uses next, react. A template fits it: next.");
  });
});
