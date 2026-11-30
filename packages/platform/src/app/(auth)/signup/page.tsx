import { redirect } from "next/navigation";
import { AuthCard, SocialButtons } from "@/components/auth";
import { MIN_PASSWORD } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Create an account", description: "Create a free Voxium account, connect GitHub or GitLab, and keep coding agents inside your architecture.", path: "/signup", image: "default" });

export default async function SignUp({ searchParams }: { searchParams: Promise<{ error?: string; email?: string }> }) {
  if (await currentUser()) redirect("/dashboard");
  const { error, email } = await searchParams;
  return (
    <AuthCard title="Create your account" lead={<>Already have one? <a href="/signin">Sign in</a>.</>} error={error}>
      <SocialButtons verb="Sign up" />
      <form method="post" action="/api/auth/signup" className="mk-auth-form">
        <label>
          <span>
            Name <span className="mk-auth-opt">(optional)</span>
          </span>
          <input type="text" name="name" autoComplete="name" maxLength={100} />
        </label>
        <label>
          Email
          <input type="email" name="email" required autoComplete="email" defaultValue={typeof email === "string" ? email.slice(0, 254) : undefined} />
        </label>
        <label>
          <span>
            Password <span className="mk-auth-opt">(at least {MIN_PASSWORD} characters)</span>
          </span>
          <input type="password" name="password" required minLength={MIN_PASSWORD} maxLength={200} autoComplete="new-password" />
        </label>
        <button type="submit" className="mk-btn mk-btn-light">Create account</button>
      </form>
      <p className="mk-auth-foot">
        By signing up you agree to the <a href="/legal/terms">Terms</a> and the <a href="/legal/privacy">Privacy Policy</a>.
      </p>
    </AuthCard>
  );
}
