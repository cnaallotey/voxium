/** Signing out is a form, never a link: a link or an image on another site could otherwise sign someone out. */
export function SignOutButton({ className, label = "Sign out" }: { className?: string; label?: string }) {
  return (
    <form method="post" action="/api/auth/logout" className="sign-out-form">
      <button type="submit" className={className}>
        {label}
      </button>
    </form>
  );
}
