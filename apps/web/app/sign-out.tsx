export function SignOut() {
  return (
    <form action="/api/v1/auth/sign-out" method="post">
      <button className="account-action" type="submit">Sign out</button>
    </form>
  );
}
