import type { Guide } from "./docs";
import { Note } from "./docs-bits";

/** The guide to single sign-on with an organization's own OpenID Connect provider. */

export const singleSignOn: Guide = {
  slug: "single-sign-on",
  group: "Working with Voxium",
  icon: "lock",
  title: "Single sign-on",
  summary: "Let your people sign in with their company account, through Okta, Microsoft Entra ID, Google Workspace or any OpenID Connect provider.",
  sections: [
    ["setup", "Setting it up"],
    ["okta", "Okta"],
    ["entra", "Microsoft Entra ID"],
    ["google", "Google Workspace"],
    ["others", "Auth0 and others"],
    ["people", "What your people see"],
    ["roles", "Roles and access"],
    ["require", "Requiring it"],
    ["recover", "If your provider fails"],
    ["remove", "Turning it off"],
    ["data", "What Voxium keeps and sends"],
  ],
  body: (
    <>
      <p>
        An Owner connects the organization to its own identity provider over OpenID Connect. It needs the Organization plan. SAML is not supported.
      </p>

      <h2 id="setup">Setting it up</h2>
      <p>
        Open the organization&apos;s <strong>Settings</strong>, then <strong>Set up single sign-on</strong>. Sign in with your own Voxium account for
        this (your password or GitHub), not through the provider you are setting up.
      </p>
      <ol>
        <li>
          Make an application for Voxium at your provider, with the redirect address the page shows. Copy its issuer address, client id and client
          secret into Voxium. Voxium reads the provider&apos;s discovery document and keys, and checks that it takes the client.
        </li>
        <li>
          Add your email domain, put the TXT record Voxium shows in its DNS, and choose <strong>Check the record</strong>. A domain belongs to one
          organization on Voxium, and only that exact domain counts: add <code>eu.example.com</code> too if people have addresses there.
        </li>
        <li>
          Choose <strong>Sign in with it yourself</strong>. That tests the whole way through, and connects your company account to your Voxium account.
        </li>
        <li>
          Choose <strong>Turn it on</strong>.
        </li>
      </ol>

      <h2 id="okta">Okta</h2>
      <ol>
        <li>
          In the Admin Console, open <strong>Applications → Applications → Create App Integration</strong>. Choose{" "}
          <strong>OIDC - OpenID Connect</strong>, then <strong>Web Application</strong>.
        </li>
        <li>
          Keep the grant type <strong>Authorization Code</strong>. Under <strong>Sign-in redirect URIs</strong>, put the address from Voxium.
        </li>
        <li>
          Under <strong>Assignments</strong>, choose who may use Voxium, and save.
        </li>
        <li>
          Copy the <strong>Client ID</strong> and the <strong>client secret</strong>. The issuer is your Okta address, such as{" "}
          <code>https://your-company.okta.com</code>, without <code>-admin</code>.
        </li>
      </ol>

      <h2 id="entra">Microsoft Entra ID</h2>
      <ol>
        <li>
          In the Entra admin center, open <strong>App registrations → New registration</strong>. Choose accounts in{" "}
          <strong>this organizational directory only</strong>. For the redirect URI, choose <strong>Web</strong> and put the address from Voxium.
        </li>
        <li>
          From the overview, copy the <strong>Application (client) ID</strong> and the <strong>Directory (tenant) ID</strong>. The issuer is{" "}
          <code>https://login.microsoftonline.com/TENANT-ID/v2.0</code>, with your tenant id in it. Addresses with <code>common</code> or{" "}
          <code>organizations</code> are refused, since they let in any company.
        </li>
        <li>
          Under <strong>Certificates &amp; secrets</strong>, make a client secret and copy its <strong>Value</strong>, not its ID. It runs out: note the
          date, and put a new one in Voxium before then.
        </li>
        <li>
          Under <strong>Token configuration</strong>, add the optional claim <strong>email</strong> to the <strong>ID</strong> token. Each person needs
          an email address on their profile.
        </li>
        <li>
          To choose who may use Voxium, open it under <strong>Enterprise applications → Properties</strong> and turn on{" "}
          <strong>Assignment required</strong>.
        </li>
      </ol>

      <h2 id="google">Google Workspace</h2>
      <ol>
        <li>
          In the Google Cloud console, use a project that belongs to your Workspace organization. Set up the OAuth consent screen with the audience{" "}
          <strong>Internal</strong>.
        </li>
        <li>
          Create an OAuth client of the type <strong>Web application</strong>. Under <strong>Authorized redirect URIs</strong>, put the address from
          Voxium.
        </li>
        <li>
          Copy the client id and client secret. The issuer is <code>https://accounts.google.com</code>.
        </li>
        <li>In Voxium, prove your Workspace&apos;s primary domain, as well as any other domain your people have addresses in.</li>
      </ol>
      <p>Anyone can make a Google account with a company address, so Voxium only takes accounts that Google says are in your Workspace.</p>

      <h2 id="others">Auth0 and others</h2>
      <p>
        Any provider with a discovery document works, if it signs ID tokens with RS, PS or ES keys and takes a client secret. Use its issuer address as
        the discovery document writes it. For Auth0, make a <strong>Regular Web Application</strong>; the issuer is your tenant&apos;s address, such as{" "}
        <code>https://your-company.eu.auth0.com</code>. Turn off public sign-up there, because whoever your provider lets in, Voxium lets in.
      </p>
      <Note>
        The issuer, and every address its discovery document names, must be https on a public host name without redirects. Providers open to anyone, such
        as GitLab.com or personal Microsoft accounts, are refused.
      </Note>

      <h2 id="people">What your people see</h2>
      <p>
        On the sign-in page they choose <strong>Sign in with your company</strong> and enter their work email address. Their provider signs them in and
        sends them back.
      </p>
      <p>
        Someone who already has a Voxium account with that address signs in to it once their own way, and then connects the two. Voxium never joins them
        on its own: your provider would otherwise be able to open accounts that are not yours.
      </p>

      <h2 id="roles">Roles and access</h2>
      <ul>
        <li>
          <strong>Workspaces:</strong> a first sign-in makes an account and joins the workspace as a Member. Only an Owner gives a higher role, on the
          People page. Someone an Owner removed stays out, even while your provider still lets them in, until they accept a new invitation.
        </li>
        <li>
          <strong>GitHub organizations:</strong> people and roles still come from GitHub. Each person signs in with GitHub once and connects their company
          account. After that, either way opens the organization, and GitHub is asked what they may do, as always.
        </li>
        <li>
          <strong>GitLab and Bitbucket:</strong> an approval in a merge request or pull request counts by the person&apos;s role there. Single sign-on
          does not change it.
        </li>
      </ul>
      <p>
        A session made by your provider opens your organization and nothing else. It cannot open the person&apos;s other organizations, or change their
        password, address or other ways to sign in.
      </p>

      <h2 id="require">Requiring it</h2>
      <p>
        An Owner who signed in through the provider can choose <strong>Require single sign-on</strong>. The organization then opens only to sessions that
        went through it. People can still sign in another way to reach their other organizations, and are asked for the company sign-in when they want
        yours. The weekly email leaves your organization out, unless it goes to an address in one of your proved domains.
      </p>
      <p>
        It covers signing in to Voxium. Reviews on GitHub, GitLab and Bitbucket count as before, under those services&apos; own sign-in, and access tokens
        made for a repository keep working until someone revokes them. A session lasts up to 8 hours, so someone you remove at your provider can stay signed
        in that long; remove them in Voxium or on GitHub to end it at once.
      </p>

      <h2 id="recover">If your provider fails</h2>
      <p>
        An Owner can always sign in their own way and open <strong>/orgs/ID/sso</strong>, or the link on their dashboard. All they can do there is sign in
        with the provider or stop requiring it. If they do stop, every Owner is emailed and the activity log records it. An Owner without a password can
        get one with <strong>Forgot your password</strong>.
      </p>
      <p>
        That means an Owner&apos;s own account can end the requirement. Give Owners a strong password, or GitHub with two-factor sign-in.
      </p>

      <h2 id="remove">Turning it off</h2>
      <ul>
        <li>
          <strong>Turn it off</strong> ends every session it made and stops requiring it. Turning it on again keeps who was connected.
        </li>
        <li>
          <strong>Removing a domain</strong> also ends those sessions, and disconnects everyone with an address in it. Members who joined a workspace only
          through it leave it.
        </li>
        <li>
          <strong>Removing the connection</strong>, or replacing it with another issuer or client id, does that for everyone.
        </li>
      </ul>
      <p>People keep the Voxium accounts they have, and anyone invited or given a role by an Owner stays. Someone who disconnects their own company account
        in their settings also leaves a workspace they joined only through it.</p>

      <h2 id="data">What Voxium keeps and sends</h2>
      <p>
        Voxium keeps the issuer, the client id, the client secret (encrypted), your domains, and for each person the provider&apos;s id for them, their
        email address and when they last signed in. It sends your provider the address someone typed, so they need not type it again, and reads their id,
        email address and name from it. It keeps no token from your provider. Cloudflare&apos;s public DNS is asked for the domain&apos;s record. Changes
        and sign-ins are in the activity log.
      </p>
    </>
  ),
};
