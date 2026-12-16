import { Company, LegalPage, Mail } from "@/components/site";
import { TableWrap } from "@/components/ui";
import { LEGAL } from "@/lib/legal";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Cookie Notice", description: "The cookies Voxium sets, what Ringline keeps in your browser, and why.", path: "/legal/cookies", image: "default" });

const SECTIONS: Array<[string, string]> = [
  ["what", "The cookies we set"],
  ["ringline", "Ringline"],
  ["none", "What we do not use"],
  ["control", "Your choices"],
  ["contact", "Contact"],
];

const COOKIES: Array<[string, string, string]> = [
  ["voxium_session", "Keeps you signed in. It holds a signed session, not your GitHub token.", "8 hours, or until you sign out"],
  ["voxium_oauth_state", "Protects the sign in with GitHub against forged requests.", "10 minutes, removed once you are signed in"],
  ["voxium_oauth", "The same for signing in with GitLab or Google.", "10 minutes"],
  ["voxium_sso", "The same for signing in through your company's own provider.", "10 minutes"],
  ["voxium_sso_next", "Remembers which organization's sign-in you were connecting, while you first sign in your own way.", "1 hour"],
  ["voxium_verify", "Ties the link that confirms your email address to the browser you signed up in.", "24 hours"],
  ["voxium_invite", "Holds an invitation while you sign up or sign in to accept it.", "7 days"],
  ["voxium_ask", "Holds the last answer you got on a repository's Ask page, encrypted, so that Voxium does not have to store it.", "10 minutes"],
  ["voxium_theme", "Remembers whether you chose the light or the dark theme. It holds only that choice, and is not set if you leave it to your device.", "1 year, or until you choose System"],
];

export default function Cookies() {
  return (
    <LegalPage title="Cookie Notice" sections={SECTIONS}>
      <h2 id="what">1. The cookies we set</h2>
      <p>
        Voxium sets only the cookies below. They are sent only to Voxium and are marked secure on HTTPS. All but the theme are
        HTTP-only, so scripts on a page cannot read them.
      </p>
      <TableWrap>
        <table>
          <thead><tr><th>Name</th><th>What it is for</th><th>How long</th></tr></thead>
          <tbody>
            {COOKIES.map(([name, what, how]) => (
              <tr key={name}><td><code>{name}</code></td><td>{what}</td><td className="muted">{how}</td></tr>
            ))}
          </tbody>
        </table>
      </TableWrap>

      <h2 id="ringline">2. Ringline</h2>
      <p>
        The site loads Ringline, a service also run by <Company />, from ringline.clientra.tech. It lets our team see who is on the site and which
        page they are on, and offer them a voice call in the browser. It sets no cookies. It keeps a random id in your browser's local storage, to
        recognise the same browser, and a session id in its session storage that lasts until you close the tab. The{" "}
        <a href="/legal/privacy#ringline">Privacy Policy</a> says what it records.
      </p>

      <h2 id="none">3. What we do not use</h2>
      <p>
        No advertising cookies or advertising scripts, and no tracking cookies. Besides Ringline, the site loads one other script from outside
        Voxium: Cloudflare Web Analytics, from static.cloudflareinsights.com, added by Cloudflare, which hosts the site. It counts visits and
        measures how fast pages load, sets no cookies and keeps nothing in your browser.
      </p>

      <h2 id="control">4. Your choices</h2>
      <p>
        Apart from the theme, which only remembers a choice you made, these cookies are strictly necessary, so the service does not ask for consent to them. You can delete any of these
        cookies, and what Ringline keeps, in your browser at any time; deleting the session cookie signs you out, and deleting Ringline's id makes
        your browser new to it. When Ringline offers you a call, you can decline it, and the offer has a link to stop offers like it.
      </p>

      <h2 id="contact">5. Contact</h2>
      <p>
        <Mail value={LEGAL.privacyEmail} />
      </p>
    </LegalPage>
  );
}
