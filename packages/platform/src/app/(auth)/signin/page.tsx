import { redirect } from "next/navigation";
import { AuthCard, SocialButtons } from "@/components/auth";
import { currentUser } from "@/lib/auth";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Sign in", description: "Sign in to Voxium with your email, GitHub, GitLab or Google.", path: "/signin", image: "default" });

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string; email?: string; next?: string }> }) {
  if (await currentUser()) redirect("/dashboard");
  const { error, email, next } = await searchParams;
  return (
    <AuthCard
      title="Sign in"
      lead={<>New to Voxium? <a href="/signup">Create an account</a>.</>}
      error={error}
      notice={typeof next === "string" && next.startsWith("/invite") ? "Sign in, then open your invitation again." : undefined}
    >
      <SocialButtons />
      <form method="post" action="/api/auth/password" className="mk-auth-form">
        <label>
          Email
          <input type="email" name="email" required autoComplete="email" defaultValue={typeof email === "string" ? email.slice(0, 254) : undefined} />
        </label>
        <label>
          Password
          <input type="password" name="password" required autoComplete="current-password" maxLength={200} />
        </label>
        <button type="submit" className="mk-btn mk-btn-light">Sign in</button>
      </form>
      <p className="mk-auth-foot">
        <a href="/sso">Sign in with your company (SSO)</a>
      </p>
      <p className="mk-auth-foot">
        <a href="/forgot">Forgot your password?</a>
      </p>
    </AuthCard>
  );
}
