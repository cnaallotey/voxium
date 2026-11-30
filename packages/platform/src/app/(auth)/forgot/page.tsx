import { AuthCard } from "@/components/auth";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Reset your password", description: "Reset your Voxium password.", path: "/forgot", image: "default", index: false });

export default async function Forgot({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <AuthCard title="Reset your password" lead="We will email you a link to set a new one." error={error}>
      <form method="post" action="/api/auth/forgot" className="mk-auth-form">
        <label>
          Email
          <input type="email" name="email" required autoComplete="email" />
        </label>
        <button type="submit" className="mk-btn mk-btn-light">Send the link</button>
      </form>
      <p className="mk-auth-foot">
        <a href="/signin">Back to sign in</a>
      </p>
    </AuthCard>
  );
}
