import { describe, expect, it } from "vitest";
import { buildGraphFromFiles, checkArchitecture, expandSymlinks, failing, inferArchitecture, isConfigPath, isSourcePath, unparsedFiles, type Architecture } from "./index.js";
import { scanRuby, underscore } from "./ruby.js";
import { parseGems } from "./ruby-resolve.js";
import { checkImport } from "./tools.js";

const requires = (code: string, file = "lib/shop/cart.rb") => scanRuby(code, file).requires.map((r) => `${r.line} ${r.at} ${r.path}`);
const refs = (code: string) => {
  const s = scanRuby(code, "x.rb");
  return s.refs.map((r) => `${r.nest < 0 ? "::" : s.nests[r.nest].length ? `${s.nests[r.nest].join("<")}: ` : ""}${r.name}`);
};
const opaque = (code: string) => scanRuby(code, "lib/shop/cart.rb").opaque.map((o) => `${o.line} ${o.kind}`);

describe("reading Ruby", () => {
  it("reads require, require_relative, load and autoload of paths that are written out", () => {
    const code = [
      "require 'json'",
      'require("shop/money")',
      "require_relative '../data/orders'",
      "require_relative \"item\" unless defined?(Item)",
      "load 'tasks/seed.rake'",
      "Kernel.require 'net/http'",
      "autoload :Invoice, 'shop/invoice'",
      "module Shop",
      "  extend ActiveSupport::Autoload",
      "  autoload :HTTPClient",
      "  autoload(:Tax, \"shop/tax\")",
      "end",
      "require File.expand_path('../boot', __FILE__)",
      "require File.expand_path('boot', __dir__)",
      "require File.join(File.dirname(__FILE__), '..', 'version')",
      'require "#{__dir__}/parts/a"',
      "require Rails.root.join('lib', 'extra')",
      "require Pathname.new(__dir__).join('p').to_s",
      "root = File.expand_path('..', __dir__)",
      'require "#{root}/shop/late"',
      "require './config/environment'",
      "require __dir__ + '/plus'",
    ].join("\n");
    expect(requires(code)).toEqual([
      "1 load json", "2 load shop/money", "3 repo lib/data/orders", "4 repo lib/shop/item", "5 load tasks/seed.rake", "6 load net/http", "7 load shop/invoice",
      "10 load shop/http_client", "11 load shop/tax", "13 repo lib/shop/boot", "14 repo lib/shop/boot", "15 repo lib/version", "16 repo lib/shop/parts/a", "17 root /lib/extra",
      "18 repo lib/shop/p", "20 repo lib/shop/late", "21 cwd config/environment", "22 repo lib/shop/plus",
    ]);
    expect(opaque(code)).toEqual([]);
  });

  it("never takes text in strings, heredocs, comments, symbols or other methods for an import", () => {
    const code = [
      "# require 'fake/line'",
      "=begin",
      "require 'fake/block'",
      "=end",
      "a = \"require 'fake/string'\"",
      "b = 'require \"fake/single\"'",
      "c = %q(require 'fake/q' (nested)) + %w[require fake/w].join",
      "d = <<~SQL + <<-'RAW'",
      "  require 'fake/heredoc'",
      "SQL",
      "  require 'fake/raw #{x}'",
      "  RAW",
      "e = /require 'fake\\/regex' [\"']/ =~ a",
      "f = a / 2 # ' require 'fake/divide'",
      "g = x ?'a':'b'",
      "params.require(:order).permit(:id)",
      "gem 'x', require: 'fake/key'",
      "h = [:require, ?', :\"require 'fake/sym'\"]",
      "cache.load('fake/load')",
      "`require 'fake/shell'`",
      "def require(name) = name",
      "x = %r{require 'fake/percent'}i",
      "puts %(require 'fake/parens')",
      "__END__",
      "require 'fake/end'",
    ].join("\n");
    const s = scanRuby(code, "x.rb");
    expect(s.unparsed).toBeUndefined();
    expect(s.requires).toEqual([]);
    expect(s.opaque).toEqual([]);
  });

  it("reads the code in strings and heredocs, and what a line looks like only to a person", () => {
    expect(refs('puts "a #{Order.find("#{Item::ID}")} b"')).toEqual(["Order", "Item::ID"]);
    expect(refs("foo(<<~A, B)\n  x #{C.new} y\nA\nD")).toEqual(["B", "C", "D"]);
    expect(refs("x = y /2\nz = Order / 3\nputs /a'b/.match(Item)")).toEqual(["Order", "Item"]);
    expect(refs("a ? B : C\n{ Key: D, E => 1 }\nfoo::F\nfoo ::G")).toEqual(["B", "C", "D", "E", "::G"]);
    expect(refs("list <<CONST\n[] << Order")).toEqual(["CONST", "Order"]);
  });

  it("keeps each constant with the modules and classes it is in, and what those declare", () => {
    const code = [
      "module Billing",
      "  class Invoice < ApplicationRecord",
      "    LIMIT = 3",
      "    has_many :lines, class_name: 'Billing::Line'",
      "    def total = lines.sum(Money::ZERO)",
      "    def pay(by) ",
      "      return if by.nil?",
      "      Gateway.charge(self) while retry?",
      "      while by do ::Audit.log end",
      "      x = if by then Card else Cash end",
      "      case by in { kind: Symbol => k } then k end",
      "    end",
      "    class << self",
      "      def build(...) = new(...)",
      "    end",
      "    Point = Struct.new(:x) do",
      "      def end = x",
      "    end",
      "  end",
      "  class Error < StandardError; end",
      "end",
      "class Billing::Refund; include Auditable; end",
    ].join("\n");
    const s = scanRuby(code, "x.rb");
    expect(s.unparsed).toBeUndefined();
    expect(s.declares.sort()).toEqual(["Billing", "Billing::Error", "Billing::Invoice", "Billing::Invoice::LIMIT", "Billing::Invoice::Point", "Billing::Refund"]);
    expect(s.spaces).toEqual(["Billing"]);
    expect(refs(code)).toEqual([
      "Billing: ApplicationRecord", "Billing::Invoice<Billing: Billing::Line", "Billing::Invoice<Billing: Money::ZERO", "Billing::Invoice<Billing: Gateway", "::Audit",
      "Billing::Invoice<Billing: Card", "Billing::Invoice<Billing: Cash", "Billing::Invoice<Billing: Symbol", "Billing::Invoice<Billing: Struct", "Billing: StandardError", "Billing::Refund: Auditable",
    ]);
  });

  it("takes what is only known when it runs for opaque, and a name that is written out for that name", () => {
    expect(opaque('require "plugins/#{name}"\nrequire path\nrequire_relative(File.join(dir, "x"))\nDir["./lib/*.rb"].each { |f| require f }\nload file if file\nautoload name, "x"')).toEqual([
      "1 require", "2 require", "3 require", "4 require", "5 require", "6 require",
    ]);
    expect(opaque("type.constantize\n\"Shop::#{type}\".safe_constantize\nObject.const_get(type)\nself.class.const_get(\"#{x}Policy\")\nnames.map(&:constantize)")).toEqual([
      "1 reflect", "2 reflect", "3 reflect", "4 reflect", "5 reflect",
    ]);
    expect(opaque("send(:require, x)\nfiles.each(&method(:require))\nobj.public_send(:const_get, x)")).toEqual(["1 require_value", "2 require_value", "3 reflect"]);
    expect(opaque("alias r require_relative\nalias :q :require\nalias_method :p, :require\nalias_method(:o, :require)\nalias reload load\nalias old new")).toEqual(["1 require_value", "2 require_value", "3 require_value", "4 require_value"]);
    expect(refs("'Billing::Invoice'.constantize\nObject.const_get(:Order)\nBilling.const_get('Refund')\nconst_get(:Own)")).toEqual(["::Billing::Invoice", "Object", "::Order", "Billing", "Billing::Refund", "Own"]);
    expect(opaque("'Billing::Invoice'.constantize\nObject.const_get(:Order)")).toEqual([]);
  });

  it("reads where a project autoloads and loads from", () => {
    const roots = (code: string) => scanRuby(code, "config/application.rb").roots.map((r) => `${r.kind} ${r.at} ${r.path}${r.names ? ` ${r.names}` : ""}`);
    expect(
      roots(
        [
          'config.autoload_paths << Rails.root.join("lib")',
          'config.eager_load_paths += %W(#{config.root}/extras #{config.root}/app/parts)',
          'config.autoload_paths += [Rails.root.join("a"), "#{Rails.root}/b"]',
          'config.autoload_paths += Dir["#{config.root}/packs/*/lib"]',
          "config.autoload_lib(ignore: %w[assets tasks])",
          'Rails.autoloaders.main.push_dir(Rails.root.join("app/services"), namespace: Services)',
          "$LOAD_PATH.unshift File.expand_path('../lib', __dir__)",
        ].join("\n"),
      ),
    ).toEqual(["autoload root /lib", "autoload root /extras", "autoload root /app/parts", "autoload root /a", "autoload root /b", "autoload root /packs/*/lib", "autoload root lib", "autoload root /app/services Services", "load repo lib"]);
    expect(scanRuby("config.autoload_paths += folders\n$:.unshift(*paths)", "config/application.rb").opaque).toEqual([{ line: 1, kind: "glob" }, { line: 2, kind: "require" }]);
    expect(scanRuby('loader = Zeitwerk::Loader.for_gem\nloader.setup', "lib/shop.rb").roots).toEqual([{ at: "repo", path: "lib", kind: "autoload" }]);
  });

  it("is an error, never a pass, for code it cannot read to its end", () => {
    for (const [code, why] of [
      ["a = 'open", /string that never closes/],
      ['a = "#{b', /string that never closes/],
      ["=begin\nopen", /comment that never closes/],
      ["x = <<~A\n open", /heredoc that never closes/],
      ["class A\n  def b\n  end", /without its end/],
      ["end", /an end on line 1 that closes nothing/],
      ["module A\n".repeat(40) + "end\n".repeat(40), /nests more than 30 classes/],
    ] as const)
      expect(scanRuby(code).unparsed).toMatch(why);
  });

  it("stays linear on code made to be slow", () => {
    const many = [
      '"#{'.repeat(25_000),
      "x <<A\n".repeat(25_000),
      `f(${"<<~A,".repeat(15_000)}\n${"#{1}\n".repeat(15_000)}${"A\n".repeat(15_000)}`,
      "x /a".repeat(50_000),
      "%w(".repeat(50_000),
      "class A;end;".repeat(25_000),
      "A::".repeat(50_000),
      "require File.join(".repeat(25_000),
      "def a(".repeat(25_000),
      "?".repeat(100_000),
    ];
    const started = process.cpuUsage().user;
    for (const code of many) scanRuby(code);
    expect((process.cpuUsage().user - started) / 1000).toBeLessThan(5000);
  });
});

describe("names and gems", () => {
  it("turns a constant into the path autoloading looks at", () => {
    expect(["Billing::Invoice", "HTMLParser", "Api::V2::HTTPClient", "Order2Item", "X"].map(underscore)).toEqual(["billing/invoice", "html_parser", "api/v2/http_client", "order2_item", "x"]);
  });

  it("reads a Gemfile's gems and a gemspec's folders", () => {
    expect(parseGems("source 'https://x.test'\ngem 'rails', '~> 7'\n  gem \"aws-sdk-s3\", require: false\n# gem 'fake'\n").gems).toEqual(["rails", "aws-sdk-s3"]);
    expect(parseGems("Gem::Specification.new do |s|\n  s.require_paths = %w[lib ext]\n  s.add_dependency 'faraday', '>= 1'\n  s.add_development_dependency('rspec')\nend\n")).toEqual({ gems: ["faraday", "rspec"], paths: ["lib", "ext"] });
    expect(["Gemfile", "x/Gemfile", "shop.gemspec", "Gemfile.lock"].map(isConfigPath)).toEqual([true, true, true, false]);
    expect(["a.rb", "lib/tasks/a.rake", "Rakefile"].map(isSourcePath)).toEqual([true, true, false]);
  });
});

const rule = { severity: "block" as const, rationale: "r" };
const arch: Architecture = {
  version: 1,
  modules: { controllers: { paths: ["app/controllers/**"] }, services: { paths: ["app/services/**"] }, models: { paths: ["app/models/**"] }, lib: { paths: ["lib/**"] } },
  layers: ["controllers", "services", "models", "lib"],
  rules: [
    { id: "L1", type: "layers", ...rule, description: "Down." },
    { id: "C1", type: "no_cycles", ...rule, description: "No cycles." },
    { id: "X1", type: "deny_external", module: "*", except: ["lib"], packages: ["stripe", "active_support"], ...rule, description: "Stripe in lib." },
    { id: "O1", type: "no_opaque_imports", ...rule, description: "No lookups." },
  ],
  exceptions: [],
};
const rails = (over: Record<string, string> = {}): Record<string, string> => ({
  Gemfile: "gem 'rails'\ngem 'stripe'\n",
  "config/application.rb": "require_relative 'boot'\nrequire 'rails/all'\nmodule Shop\n  class Application < Rails::Application\n    config.autoload_lib(ignore: %w[tasks])\n  end\nend\n",
  "config/boot.rb": "require 'bundler/setup'\n",
  "app/controllers/billing/invoices_controller.rb": "module Billing\n  class InvoicesController < ApplicationController\n    def show = Invoice.find(params.require(:id))\n  end\nend\n",
  "app/controllers/application_controller.rb": "class ApplicationController < ActionController::Base\nend\n",
  "app/services/billing/charge.rb": "class Billing::Charge\n  def call(invoice) = PaymentGateway.new.pay(invoice, Billing::Invoice::LIMIT)\nend\n",
  "app/models/application_record.rb": "class ApplicationRecord < ActiveRecord::Base\nend\n",
  "app/models/billing/invoice.rb": "class Billing::Invoice < ApplicationRecord\n  include Payable\n  LIMIT = 3\nend\n",
  "app/models/concerns/payable.rb": "module Payable\n  extend ActiveSupport::Concern\nend\n",
  "lib/payment_gateway.rb": "class PaymentGateway\n  def pay(*) = Stripe::Charge.create\nend\n",
  ...over,
});
const violations = (files: Record<string, string>, a = arch) => failing(checkArchitecture(a, buildGraphFromFiles(files))).map((v) => v.id).sort();
const only = (id: string, files: Record<string, string>, a = arch) => violations(files, a).filter((v) => v.startsWith(id));
const links = (files: Record<string, string>, from: string) =>
  buildGraphFromFiles(files).edges.filter((e) => e.from === from).map((e) => e.to ?? `gem ${e.pkg}`).sort();

describe("Rails checked by the rules", () => {
  it("resolves constants to the files autoloading finds them in, by the modules around them", () => {
    const files = rails();
    expect(violations(files).filter((v) => !v.startsWith("X1"))).toEqual([]);
    expect(links(files, "app/controllers/billing/invoices_controller.rb")).toEqual(["app/controllers/application_controller.rb", "app/models/billing/invoice.rb"]);
    expect(links(files, "app/services/billing/charge.rb")).toEqual(["app/models/billing/invoice.rb", "lib/payment_gateway.rb"]);
    expect(links(files, "app/models/billing/invoice.rb")).toEqual(["app/models/application_record.rb", "app/models/concerns/payable.rb"]);
    expect(links(files, "lib/payment_gateway.rb")).toEqual(["gem stripe"]);
    expect(links(files, "app/controllers/application_controller.rb")).toEqual(["gem actionpack"]);
    expect(links(files, "config/application.rb")).toEqual(["config/boot.rb", "gem rails", "gem railties"].slice(0, 2));
    // The nearest one wins, as in Ruby: in Billing, Invoice is Billing::Invoice; with `class Billing::X` around it, it is ::Invoice.
    const two = rails({ "app/models/invoice.rb": "class Invoice; end\n", "app/services/a.rb": "module Billing\n  class A; X = Invoice; end\nend\n", "app/services/b.rb": "class Billing::B; X = Invoice; end\n", "app/services/c.rb": "module Billing\n  C = ::Invoice\nend\n" });
    expect(links(two, "app/services/a.rb")).toEqual(["app/models/billing/invoice.rb"]);
    expect(links(two, "app/services/b.rb")).toEqual(["app/models/invoice.rb"]);
    expect(links(two, "app/services/c.rb")).toEqual(["app/models/invoice.rb"]);
  });

  it("fails a constant that points up, a cycle, a denied gem however it is written, and a looked up class", () => {
    expect(only("L1", rails({ "app/models/up.rb": "class Up\n  def a = Billing::InvoicesController\nend\n" }))).toEqual(["L1:app/models/up.rb->app/controllers/billing/invoices_controller.rb"]);
    expect(only("C1", rails({ "app/models/up.rb": "class Up\n  def a = Billing::Charge.new\nend\n" }))).toHaveLength(1);
    expect(only("X1", rails({ "app/models/pay.rb": "class Pay\n  A = Stripe::Charge\nend\n", "app/models/pay2.rb": "require 'stripe'\nrequire 'active_support/core_ext/hash'\n" }))).toEqual([
      "X1:app/models/concerns/payable.rb->activesupport", "X1:app/models/pay.rb->stripe", "X1:app/models/pay2.rb->activesupport", "X1:app/models/pay2.rb->stripe",
    ]);
    expect(only("O1", rails({ "app/models/find.rb": "class Find\n  def a(t) = t.constantize\nend\n" }))).toHaveLength(1);
  });

  it("finds acronyms, reopened classes and constants of another case where they are", () => {
    const files = rails({
      "app/models/oauth_token.rb": "class OAuthToken; end\n",
      "app/models/statuses.rb": "class Statuses; end\n",
      "app/services/use.rb": "class Use\n  A = OAuthToken\n  B = STATUSES\n  C = String\n  D = Missing::Thing\n  E = Billing::Nope\nend\n",
      "lib/core_ext/string.rb": "class String\n  def shout = upcase\nend\n",
    });
    expect(links(files, "app/services/use.rb")).toEqual(["app/models/oauth_token.rb"]);
    // Billing is a module of the tree that has no Nope.
    expect(buildGraphFromFiles(files).unresolved).toBe(1);
  });

  it("keeps the applications of a monorepo apart, and shares the gems, engines and packs", () => {
    const files = {
      "apps/a/Gemfile": "gem 'rails'\n",
      "apps/a/config/application.rb": "class A < Rails::Application; end\n",
      "apps/a/app/models/order.rb": "class Order; X = Tax::Rate; Y = Cards::Deck; end\n",
      "apps/a/packs/cards/app/public/cards/deck.rb": "module Cards; class Deck; X = Order; end; end\n",
      "apps/b/config/application.rb": "class B < Rails::Application; end\n",
      "apps/b/app/models/order.rb": "class Order; end\n",
      "apps/b/app/models/use.rb": "require 'tax'\nclass Use; X = Order; end\n",
      "gems/tax/tax.gemspec": "Gem::Specification.new { |s| s.name = 'tax' }\n",
      "gems/tax/lib/tax.rb": "require 'tax/rate'\nrequire 'tax/gone'\nmodule Tax; end\n",
      "gems/tax/lib/tax/rate.rb": "module Tax; class Rate; end; end\n",
      "engines/ship/app/models/ship/label.rb": "module Ship; class Label; end; end\n",
      "apps/b/app/models/ship_it.rb": "class ShipIt; X = Ship::Label; end\n",
    };
    expect(links(files, "apps/a/app/models/order.rb")).toEqual(["apps/a/packs/cards/app/public/cards/deck.rb", "gems/tax/lib/tax/rate.rb"]);
    expect(links(files, "apps/a/packs/cards/app/public/cards/deck.rb")).toEqual(["apps/a/app/models/order.rb"]);
    expect(links(files, "apps/b/app/models/use.rb")).toEqual(["apps/b/app/models/order.rb", "gems/tax/lib/tax.rb"]);
    expect(links(files, "apps/b/app/models/ship_it.rb")).toEqual(["engines/ship/app/models/ship/label.rb"]);
    expect(links(files, "gems/tax/lib/tax.rb")).toEqual(["gem tax/gone", "gems/tax/lib/tax/rate.rb"]);
    expect(buildGraphFromFiles(files).unresolved).toBe(1);
  });

  it("does not take what a test declares for what the code means, and checks the test itself", () => {
    const files = rails({ "spec/support/fake.rb": "class Receipt; end\n", "app/services/r.rb": "class R; X = Receipt; end\n", "spec/models/invoice_spec.rb": "require 'rails_helper'\nRSpec.describe Billing::Invoice do\n  it { Receipt.new }\nend\n", "spec/rails_helper.rb": "" });
    expect(links(files, "app/services/r.rb")).toEqual([]);
    expect(links(files, "spec/models/invoice_spec.rb")).toEqual(["app/models/billing/invoice.rb", "spec/rails_helper.rb", "spec/support/fake.rb"]);
  });

  it("proposes the folders of app, the packs or those of a gem as modules", () => {
    expect(inferArchitecture(buildGraphFromFiles(rails())).architecture.layers).toEqual(["controllers", "services", "models"]);
    const packs = { "packs/a/app/models/a.rb": "class A; X = B; end\n", "packs/b/app/models/b.rb": "class B; end\n", "config/application.rb": "class S < Rails::Application; end\n" };
    expect(inferArchitecture(buildGraphFromFiles(packs)).architecture.layers).toEqual(["a", "b"]);
    const gem = { "shop.gemspec": "", "lib/shop.rb": "require 'shop/web/app'\n", "lib/shop/web/app.rb": "require 'shop/data/store'\n", "lib/shop/data/store.rb": "" };
    expect(inferArchitecture(buildGraphFromFiles(gem)).architecture.layers).toEqual(["web", "data"]);
  });

  it("makes a file it cannot read an error, follows links, and answers check_import", () => {
    expect(unparsedFiles(buildGraphFromFiles(rails({ "app/models/bad.rb": "class Bad\n" }))).map((u) => u.file)).toEqual(["app/models/bad.rb"]);
    const linked = expandSymlinks({ "app/a.rb": "X = 1\n" }, { "lib/l.rb": "app/a.rb", "lib/m.rb": "script" });
    expect(links(linked, "lib/l.rb")).toEqual(["app/a.rb"]);
    expect(buildGraphFromFiles(linked).unparsed.map((u) => u.file)).toEqual(["lib/m.rb"]);
    const ctx = { arch, files: rails() } as never;
    expect(checkImport(ctx, "app/models/application_record.rb", "Billing::Charge")).toMatchObject({ allowed: false, toModule: "services" });
    expect(checkImport(ctx, "app/controllers/application_controller.rb", "Billing::Invoice")).toMatchObject({ allowed: true, toModule: "models" });
    expect(checkImport(ctx, "app/controllers/application_controller.rb", "payment_gateway")).toMatchObject({ allowed: true, toModule: "lib" });
    expect(checkImport(ctx, "app/models/application_record.rb", "Stripe::Charge")).toMatchObject({ allowed: false });
    expect(checkImport(ctx, "app/models/application_record.rb", "app/services/billing/charge.rb")).toMatchObject({ allowed: false, toModule: "services" });
  });
});

describe("Ruby without Rails", () => {
  const gem = (over: Record<string, string> = {}) => ({
    "shop.gemspec": "Gem::Specification.new do |s|\n  s.add_dependency 'faraday'\nend\n",
    "lib/shop.rb": "require 'shop/web/app'\nmodule Shop\n  class Error < StandardError; end\nend\n",
    "lib/shop/web/app.rb": "require_relative '../data/store'\nmodule Shop::Web; class App; end; end\n",
    "lib/shop/data/store.rb": "require 'faraday'\nmodule Shop\n  module Data\n    class Store\n      def a = raise(Error)\n    end\n  end\nend\n",
    "lib/tasks/run.rake": "task(:run) { load 'script/seed' }\n",
    ...over,
  });
  it("resolves requires on the load path, and constants to the files that declare them", () => {
    expect(links(gem(), "lib/shop.rb")).toEqual(["lib/shop/web/app.rb"]);
    expect(links(gem(), "lib/shop/data/store.rb")).toEqual(["gem faraday", "lib/shop.rb"]);
    const g = buildGraphFromFiles(gem({ "test/app_test.rb": "require 'test_helper'\nrequire 'shop'\nShop::Web::App\n", "test/test_helper.rb": "$LOAD_PATH.unshift File.expand_path('../lib', __dir__)\n" }), { paths: ["script/seed", ...Object.keys(gem())] });
    expect(g.edges.filter((e) => e.from === "test/app_test.rb").map((e) => e.to)).toEqual(["test/test_helper.rb", "lib/shop.rb", "lib/shop/web/app.rb"]);
    // load runs a file whatever it is called: one that was not read is opaque.
    expect(g.opaque).toEqual([{ file: "lib/tasks/run.rake", line: 1, kind: "require" }]);
  });

  it("still sees where a require led before the change edited the gemspec", () => {
    const before = { "a/a.gemspec": "s.require_paths = ['code']\n", "a/code/a.rb": "", "b/b.gemspec": "", "b/lib/b.rb": "require 'a'\n" };
    const after = { ...before, "a/a.gemspec": "" };
    expect(buildGraphFromFiles(after).edges.map((e) => e.to ?? e.pkg)).toEqual(["a"]);
    expect(buildGraphFromFiles(after, { configBefore: before }).edges.map((e) => e.to ?? e.pkg)).toEqual(["a", "a/code/a.rb"]);
  });

  it("calls a file unread that adds more patterns of folders than can be held against the tree", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `    config.autoload_paths += Dir["packs/x${i}*/lib"]`).join("\n");
    const app = (n: number) => buildGraphFromFiles({ "config/application.rb": `module Shop\n  class Application < Rails::Application\n${lines(n)}\n  end\nend\n`, "packs/x1a/lib/order.rb": "class Order\nend\n" });
    expect(app(100).unparsed).toEqual([]);
    expect(app(101).unparsed).toEqual([{ file: "config/application.rb", reason: "adds folders to load from by more patterns than can be read" }]);
  });

  it("resolves constants in bounded time, however deep they are", () => {
    const deep = `${Array.from({ length: 30 }, (_, i) => `module M${i}`).join("\n")}\n${Array.from({ length: 9000 }, (_, i) => `A${i}::B::C::D`).join("\n")}\n${"end\n".repeat(30)}`;
    const started = process.cpuUsage().user;
    const g = buildGraphFromFiles({ "lib/deep.rb": deep, "lib/a.rb": "module A1; module B; module C; D = 1; end; end; end\n" });
    expect((process.cpuUsage().user - started) / 1000).toBeLessThan(4000);
    expect(g.edges.map((e) => e.to)).toEqual(["lib/a.rb"]);
  });
});
