import '../lib/api'; // points the shared sign-in forms at this console's slice of the API
import { ForgotForm, LoginForm, ResetForm } from '@cadlete/ui/auth';

export function ConsoleLogin() {
  return (
    <LoginForm eyebrow="Staff console" title="Sign in" sub="For CADLETE team members only. Accounts are created by an administrator." />
  );
}

export function ConsoleForgot() {
  return <ForgotForm />;
}

export function ConsoleReset() {
  return <ResetForm />;
}
