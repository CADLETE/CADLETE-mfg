import '../lib/api'; // points the shared sign-in forms at this console's slice of the API
import { ForgotForm, LoginForm, ResetForm } from '@cadlete/ui/auth';

export function ConsoleLogin() {
  return (
    <LoginForm eyebrow="Admin console" title="Sign in" sub="Administrators only. Pricing, settings and staff accounts are managed here." />
  );
}

export function ConsoleForgot() {
  return <ForgotForm />;
}

export function ConsoleReset() {
  return <ResetForm />;
}
