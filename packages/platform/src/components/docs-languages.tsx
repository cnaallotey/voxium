import type { Guide } from "./docs";
import { Code, Note } from "./docs-bits";

/** The guides to the languages added after the first ones: Ruby, Swift and Dart. */

export const ruby: Guide = {
  slug: "ruby",
  group: "Reference",
  icon: "terminal",
  title: "Ruby",
  summary: "How Voxium reads Ruby's requires and the constants Rails loads by name, in applications, packs, engines and gems.",
  sections: [
    ["reading", "How files are read"],
    ["constants", "Constants and autoloading"],
    ["requires", "How requires resolve"],
    ["example", "An example"],
    ["modules", "Modules"],
    ["opaque", "Dynamic code"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">
        Ruby files (<code>.rb</code>, <code>.rake</code>) are checked by the same rules as the rest of your code, with or without Rails.
      </p>

      <h2 id="reading">How files are read</h2>
      <p>
        Voxium reads Ruby with a tokenizer that knows its comments, <code>=begin</code> blocks, strings, <code>%w[…]</code> literals, heredocs, regular
        expressions and the code in <code>{"#{…}"}</code>, so text in a string or a comment is never taken for an import. It never runs your code. Two
        things count as imports: the files a file requires, and the constants it names.
      </p>
      <Code>{`require "shop/money"
require_relative "../data/orders"
autoload :Invoice, "shop/invoice"
require File.expand_path("../lib/shop", __dir__)

class OrdersController < ApplicationController   # app/controllers/application_controller.rb
  def show = Billing::Invoice.find(params[:id])  # app/models/billing/invoice.rb
end`}</Code>
      <p>A file it cannot read to its end makes the check an error, never a pass.</p>

      <h2 id="constants">Constants and autoloading</h2>
      <ul>
        <li>
          A constant is looked up as Ruby does: in the modules and classes around the code from the inside out, then at the top. In{" "}
          <code>module Billing</code>, <code>Invoice</code> is <code>Billing::Invoice</code> when there is one.
        </li>
        <li>
          In a Rails application it leads to the file that autoloading (Zeitwerk) expects it in: below each folder of <code>app/</code>, its{" "}
          <code>concerns</code>, and the folders that <code>autoload_paths</code>, <code>eager_load_paths</code>, <code>autoload_lib</code> and{" "}
          <code>push_dir</code> add. Acronyms need no setup: <code>HTMLParser</code> is found in <code>html_parser.rb</code>.
        </li>
        <li>Elsewhere, and for what is not in its usual place, it leads to the files that declare it.</li>
        <li>
          Engines, packs (<code>packs/billing/app/…</code>) and gems in the repository are seen by every application. Two applications in one
          repository do not see each other&apos;s names.
        </li>
        <li>
          <code>class_name: &quot;Billing::Line&quot;</code>, <code>&quot;Billing::Line&quot;.constantize</code> and{" "}
          <code>const_get(:Order)</code> count as the constant they write out.
        </li>
      </ul>

      <h2 id="requires">How requires resolve</h2>
      <ul>
        <li>
          <code>require</code> looks in <code>lib</code>, <code>spec</code> and <code>test</code> of the folders above the file, in what the code adds to{" "}
          <code>$LOAD_PATH</code>, and in the <code>require_paths</code> of each gemspec in the repository.
        </li>
        <li>
          Anything else is a gem. A <code>deny_external</code> rule that names a gem covers each way to reach it, when the <code>Gemfile</code> or
          gemspec lists it: <code>stripe</code> covers <code>require &quot;stripe/webhook&quot;</code> and <code>Stripe::Charge</code>.
        </li>
      </ul>

      <h2 id="example">An example</h2>
      <p>With these modules, a model that reaches for a service fails the check:</p>
      <Code label="voxium/architecture.json">{`"modules": {
  "controllers": { "paths": ["app/controllers/**"] },
  "services": { "paths": ["app/services/**"] },
  "models": { "paths": ["app/models/**"] }
},
"layers": ["controllers", "services", "models"]`}</Code>
      <Code label="app/models/order.rb">{`class Order < ApplicationRecord
  after_create { Billing::Charge.call(self) }  # LAYER01: models may not import services
end`}</Code>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a Rails application gets the folders under <code>app/</code> as modules, one with packs gets its packs, and a gem the folders under{" "}
        <code>lib/&lt;name&gt;/</code>. <code>check_import</code> takes constants (<code>Billing::Invoice</code>), required paths and gems.
      </p>

      <h2 id="opaque">Dynamic code</h2>
      <p>
        A <code>require</code>, <code>load</code> or <code>autoload</code> of a computed path, as in{" "}
        <code>{"Dir[\"plugins/*.rb\"].each { |f| require f }"}</code>, and <code>constantize</code> or <code>const_get</code> of a name that is not
        written out, are opaque imports, reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>
          Names that Rails works out by convention are not seen: the class behind <code>has_many :orders</code> without a <code>class_name</code>, the
          controller behind a route, and code in <code>eval</code>.
        </li>
        <li>Templates (<code>.erb</code>, <code>.haml</code>), and Ruby files without a <code>.rb</code> or <code>.rake</code> ending, such as a Rakefile, are not read.</li>
        <li>An inflection of your own counts only when it changes case or underscores. A file found no other way is found by what it declares.</li>
      </ul>
    </>
  ),
};

export const swift: Guide = {
  slug: "swift",
  group: "Reference",
  icon: "terminal",
  title: "Swift",
  summary: "How Voxium reads Swift imports and resolves them through the targets of your Swift packages, and what an Xcode project leaves out.",
  sections: [
    ["reading", "How imports are read"],
    ["targets", "How names resolve"],
    ["same-target", "Inside one target"],
    ["example", "An example"],
    ["modules", "Modules"],
    ["opaque", "Dynamic code"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">Swift files (<code>.swift</code>) are checked by the same rules as the rest of your code, through the targets of your Swift packages.</p>

      <h2 id="reading">How imports are read</h2>
      <p>
        Voxium reads Swift with a tokenizer that knows its nested comments, strings with their interpolation, raw and multi-line strings and regular
        expression literals, so text in a string or a comment is never taken for an import. Every form counts:
      </p>
      <Code>{`import Data
@testable import Data
import struct Data.Order
public import Networking
@_exported import Design`}</Code>
      <p>A file it cannot read to its end makes the check an error, never a pass.</p>

      <h2 id="targets">How names resolve</h2>
      <ul>
        <li>
          Each <code>Package.swift</code> in the repository is read, never run: its targets with their names, their <code>path</code>, and the
          folders the package manager gives them otherwise (<code>Sources/Data</code>, <code>Tests/DataTests</code>).
        </li>
        <li>
          An import of a target is judged once, by the target&apos;s folder, so a violation reads <code>Sources/Data/Store.swift-&gt;Sources/UI/</code>{" "}
          and a new file in the target is no new violation.
        </li>
        <li>
          Anything else is a package from outside, and a <code>deny_external</code> rule names it as the import does: <code>Alamofire</code>,{" "}
          <code>UIKit</code>.
        </li>
      </ul>

      <h2 id="same-target">Inside one target</h2>
      <p>
        Files of one target see each other without an import. So that modules made of folders inside a target can be checked, a type that a file names
        and another file of its target declares counts as an import of that file.
      </p>

      <h2 id="example">An example</h2>
      <p>The folders of one target as modules, with a view model that must not know its view:</p>
      <Code label="voxium/architecture.json">{`"modules": {
  "views": { "paths": ["Sources/Shop/Views/**"] },
  "models": { "paths": ["Sources/Shop/Models/**"] }
},
"layers": ["views", "models"]`}</Code>
      <Code label="Sources/Shop/Models/CartModel.swift">{`final class CartModel {
  func screen() -> CartView { CartView(model: self) }  // LAYER01: models may not import views
}`}</Code>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a repository with several targets or packages gets one module each, and a package with one target the folders in it.{" "}
        <code>check_import</code> takes the name of a module, such as <code>Data</code>.
      </p>

      <h2 id="opaque">Dynamic code</h2>
      <p>
        <code>NSClassFromString</code> of a name that is not written out is an opaque import, reported by <code>no_opaque_imports</code>. Where a{" "}
        <code>Package.swift</code> works out the name of a target in code, Voxium goes by the folders under <code>Sources</code> and says so at setup. An
        import of a target whose folder it cannot tell is opaque too.
      </p>

      <h2 id="limits">Limits</h2>
      <Note tone="warn">
        Xcode project files (<code>.xcodeproj</code>) are not read. Swift files in no package have only the imports they write, so types used within or
        between targets of an Xcode project are not seen. Setup says so when it finds such files.
      </Note>
      <ul>
        <li>
          Inside a target only types count. A use of another file&apos;s function, global or extension member, or of a value whose type is never named, is
          not seen.
        </li>
        <li><code>#if</code> is not applied: every branch counts.</li>
        <li>Targets of C, Objective-C or binary code count as packages from outside. Macros and plugins are not expanded.</li>
      </ul>
    </>
  ),
};

export const dart: Guide = {
  slug: "dart",
  group: "Reference",
  icon: "terminal",
  title: "Dart and Flutter",
  summary: "How Voxium reads Dart imports, exports and parts, and resolves package addresses through the pubspec.yaml files of your repository.",
  sections: [
    ["reading", "How imports are read"],
    ["resolving", "How addresses resolve"],
    ["example", "An example"],
    ["modules", "Modules"],
    ["generated", "Generated files"],
    ["opaque", "Dynamic code"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">Dart files (<code>.dart</code>) are checked by the same rules as the rest of your code, in one package or a workspace of them.</p>

      <h2 id="reading">How imports are read</h2>
      <p>
        Voxium reads Dart with a tokenizer that knows its nested comments, and its raw, multi-line and interpolated strings, so text in a string or a
        comment is never taken for an import. Every directive counts, and every address of a conditional import:
      </p>
      <Code>{`import 'package:shop/data/orders.dart' show Order;
import '../data/orders.dart' deferred as orders;
export 'src/cart.dart';
part 'cart_state.dart';
part of 'cart.dart';
import 'stub.dart' if (dart.library.io) 'io.dart' if (dart.library.js_interop) 'web.dart';`}</Code>
      <p>A file it cannot read to its end makes the check an error, never a pass.</p>

      <h2 id="resolving">How addresses resolve</h2>
      <ul>
        <li>A relative address resolves from the file.</li>
        <li>
          <code>package:shop/…</code> leads to the <code>lib/</code> folder of the package of that name in the repository: the file&apos;s own, one that
          its <code>pubspec.yaml</code> names by path, or any other of the workspace.
        </li>
        <li>
          Anything else is a package from outside. A <code>deny_external</code> rule names it as the pubspec does (<code>http</code>), and the
          libraries of Dart itself with their prefix (<code>dart:io</code>).
        </li>
      </ul>

      <h2 id="example">An example</h2>
      <p>With these modules, a repository class that imports a widget fails the check:</p>
      <Code label="voxium/architecture.json">{`"modules": {
  "ui": { "paths": ["lib/ui/**"] },
  "data": { "paths": ["lib/data/**"] }
},
"layers": ["ui", "data"]`}</Code>
      <Code label="lib/data/orders.dart">{`import 'package:shop/ui/order_page.dart';  // LAYER01: data may not import ui`}</Code>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a package gets the folders under <code>lib/</code> (or <code>lib/src/</code>) as modules, and a workspace its packages.{" "}
        <code>check_import</code> takes <code>package:</code> addresses and paths of the repository.
      </p>

      <h2 id="generated">Generated files</h2>
      <p>
        Setup proposes to ignore the files that code generators write, such as <code>*.g.dart</code>, <code>*.freezed.dart</code> and{" "}
        <code>*.pb.dart</code>, when they are committed. A <code>part</code> that names one that is not committed is not counted as missing.
      </p>

      <h2 id="opaque">Dynamic code</h2>
      <p>
        <code>Isolate.spawnUri</code>, unless it names a <code>package:</code> address, and libraries loaded through <code>dart:mirrors</code> are opaque
        imports, reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Types that reach a file through another library&apos;s members, without an import of their own, are not seen.</li>
        <li>Routes and assets named by a string are not followed.</li>
        <li>A <code>pubspec.yaml</code> without a name that can be read makes the check an error for the files below it.</li>
      </ul>
    </>
  ),
};
